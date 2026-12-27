/**
 * InfrastructureGenerator integration tests for the compute-app deploy flow.
 *
 * Drives the generator with a config that has `infrastructure.compute` set
 * and asserts the resulting CloudFormation template contains the deploy
 * staging bucket, EC2 with the right tags, and the IAM policy granting
 * the instance read access to its own deploy bucket.
 */

import type { CloudConfig } from '@ts-cloud/core'
import { describe, expect, it } from 'bun:test'
import { InfrastructureGenerator } from '../src/generators/infrastructure'

function generate(config: CloudConfig, environment: 'production' | 'staging' | 'development' = 'production'): any {
  const generator = new InfrastructureGenerator({ config, environment })
  generator.generate()
  return JSON.parse(generator.toJSON())
}

const baseConfig: CloudConfig = {
  project: { name: 'My App', slug: 'my-app', region: 'us-east-1' },
  environments: { production: { type: 'production' } },
  sites: {
    web: {
      domain: 'my-app.example.com',
      root: '.output',
      build: 'bun run build',
      start: 'bun run server.ts',
      port: 3000,
    },
  },
  infrastructure: {
    compute: {
      size: 'small',
      runtime: 'bun',
      systemPackages: ['sqlite'],
    },
    database: 'sqlite',
    dns: {
      provider: 'route53',
      hostedZoneId: 'Z01234567890ABC',
      domain: 'my-app.example.com',
    },
  },
}

describe('InfrastructureGenerator (compute-app mode)', () => {
  it('provisions a deploy staging bucket with the conventional name + 7-day lifecycle', () => {
    const template = generate(baseConfig)

    const buckets = Object.entries(template.Resources).filter(([, r]: [string, any]) => r.Type === 'AWS::S3::Bucket')
    const deployBucket = buckets.find(([, r]: [string, any]) => r.Properties?.BucketName === 'my-app-production-deploy')

    expect(deployBucket).toBeDefined()
    const props = (deployBucket![1] as any).Properties
    expect(props.PublicAccessBlockConfiguration).toEqual({
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    })
    expect(props.LifecycleConfiguration.Rules[0]).toMatchObject({
      Status: 'Enabled',
      ExpirationInDays: 7,
      Prefix: 'releases/',
    })
  })

  it('exposes a deployBucketName output that the deploy command can read', () => {
    const template = generate(baseConfig)
    expect(template.Outputs?.deployBucketName).toBeDefined()
    expect(template.Outputs.deployBucketName.Value).toEqual({
      Ref: expect.stringContaining('DeployBucket'),
    })
  })

  it('tags the EC2 instance with Project / Environment / Role / ManagedBy', () => {
    const template = generate(baseConfig)
    const instances = Object.entries(template.Resources).filter(
      ([, r]: [string, any]) => r.Type === 'AWS::EC2::Instance',
    )
    expect(instances.length).toBeGreaterThan(0)

    const tags: Array<{ Key: string; Value: string }> = (instances[0][1] as any).Properties.Tags || []
    const tagMap = Object.fromEntries(tags.map((t) => [t.Key, t.Value]))

    expect(tagMap.Project).toBe('my-app')
    expect(tagMap.Environment).toBe('production')
    expect(tagMap.Role).toBe('app')
    expect(tagMap.ManagedBy).toBe('ts-cloud')
  })

  it('grants the instance IAM role s3:GetObject on the deploy bucket only', () => {
    const template = generate(baseConfig)
    const role = Object.values(template.Resources).find((r: any) => r.Type === 'AWS::IAM::Role') as any

    expect(role).toBeDefined()
    const policies = role.Properties.Policies || []
    const deployPolicy = policies.find((p: any) => p.PolicyName === 'DeployBucketRead')
    expect(deployPolicy).toBeDefined()

    const stmt = deployPolicy.PolicyDocument.Statement[0]
    expect(stmt.Action).toEqual(['s3:GetObject', 's3:ListBucket'])
    expect(stmt.Resource).toEqual(['arn:aws:s3:::my-app-production-deploy', 'arn:aws:s3:::my-app-production-deploy/*'])
  })

  it('opens 80/443 plus the API and SSR site ports in the security group, but NOT 22', () => {
    const template = generate({
      ...baseConfig,
      sites: {
        api: {
          domain: 'api.my-app.example.com',
          root: '.output/api',
          start: 'bun run api.ts',
          port: 4000,
        },
      },
    })

    const sg = Object.values(template.Resources).find((r: any) => r.Type === 'AWS::EC2::SecurityGroup') as any
    const ingressPorts = (sg.Properties.SecurityGroupIngress as any[]).map((i) => i.FromPort)

    // SSH is closed by default — shell access is via SSM Session Manager,
    // deploys go through SSM Run Command. No port 22 needed.
    expect(ingressPorts).not.toContain(22)

    expect(ingressPorts).toContain(80)
    expect(ingressPorts).toContain(443)
    expect(ingressPorts).toContain(3008)
    expect(ingressPorts).toContain(4000)
  })

  it('routes the public /api/* CloudFront origin to the API port', () => {
    const template = generate({
      ...baseConfig,
      sites: {
        public: {
          domain: 'my-app.example.com',
          root: 'dist',
        },
      },
      infrastructure: {
        ...baseConfig.infrastructure!,
        storage: {
          public: {
            website: {
              indexDocument: 'index.html',
              errorDocument: 'index.html',
            },
          },
        },
        ssl: {
          enabled: true,
          certificateArn: 'arn:aws:acm:us-east-1:123456789012:certificate/test',
        },
      },
    })

    const distribution = Object.values(template.Resources).find(
      (r: any) => r.Type === 'AWS::CloudFront::Distribution',
    ) as any
    const origins = distribution.Properties.DistributionConfig.Origins
    const apiOrigin = origins.find((origin: any) => String(origin.Id).includes('-api'))

    expect(apiOrigin.CustomOriginConfig.HTTPPort).toBe(3008)
    const pathPatterns = distribution.Properties.DistributionConfig.CacheBehaviors.map(
      (behavior: any) => behavior.PathPattern,
    )
    expect(pathPatterns).toContain('/api/*')
    expect(pathPatterns).toContain('/auth/*')
    expect(distribution.Properties.DistributionConfig.CacheBehaviors).toContainEqual(
      expect.objectContaining({
        PathPattern: '/api/*',
        TargetOriginId: apiOrigin.Id,
      }),
    )
  })

  it('routes compute paths for storage buckets with routeCompute enabled', () => {
    const template = generate({
      ...baseConfig,
      sites: {
        public: {
          domain: 'my-app.example.com',
          root: 'dist',
        },
      },
      infrastructure: {
        ...baseConfig.infrastructure!,
        storage: {
          site: {
            website: {
              indexDocument: 'index.html',
              errorDocument: 'index.html',
            },
            aliases: ['my-app.example.com'],
            routeCompute: true,
          },
        },
        ssl: {
          enabled: true,
          certificateArn: 'arn:aws:acm:us-east-1:123456789012:certificate/test',
        },
      },
    })

    const distribution = Object.values(template.Resources).find(
      (r: any) =>
        r.Type === 'AWS::CloudFront::Distribution' &&
        r.Properties.DistributionConfig.Aliases?.includes('my-app.example.com'),
    ) as any
    const pathPatterns = distribution.Properties.DistributionConfig.CacheBehaviors.map(
      (behavior: any) => behavior.PathPattern,
    )

    expect(pathPatterns).toContain('/auth/*')
    expect(pathPatterns).toContain('/publisher/api/*')
  })

  it('routes compute paths for standalone CDN distributions with routeCompute', () => {
    const template = generate({
      ...baseConfig,
      infrastructure: {
        ...baseConfig.infrastructure!,
        cdn: {
          main: {
            origin: 'my-app-production-site.s3.us-east-1.amazonaws.com',
            customDomain: 'my-app.example.com',
            routeCompute: true,
          },
        },
        ssl: {
          enabled: true,
          certificateArn: 'arn:aws:acm:us-east-1:123456789012:certificate/test',
        },
      },
    })

    const distribution = Object.values(template.Resources).find(
      (r: any) => r.Type === 'AWS::CloudFront::Distribution',
    ) as any
    const pathPatterns = distribution.Properties.DistributionConfig.CacheBehaviors.map(
      (behavior: any) => behavior.PathPattern,
    )

    expect(pathPatterns).toContain('/auth/*')
    expect(pathPatterns).toContain('/api/*')
  })

  it('configures Origin Shield for standalone CDN origins', () => {
    const template = generate({
      ...baseConfig,
      infrastructure: {
        ...baseConfig.infrastructure!,
        cdn: {
          main: {
            origin: 'my-app-production-site.s3.us-east-1.amazonaws.com',
            originShield: true,
            originShieldRegion: 'us-west-2',
          },
        },
      },
    })

    const distribution = Object.values(template.Resources).find(
      (resource: any) => resource.Type === 'AWS::CloudFront::Distribution',
    ) as any

    expect(distribution.Properties.DistributionConfig.Origins[0].OriginShield).toEqual({
      Enabled: true,
      OriginShieldRegion: 'us-west-2',
    })
  })

  it('provisions an S3-backed Transfer Family SFTP server', () => {
    const template = generate({
      ...baseConfig,
      infrastructure: {
        ...baseConfig.infrastructure!,
        sftp: {
          bucket: 'my-app-production-uploads',
          users: {
            deploy: { sshPublicKeys: ['ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITest'] },
          },
        },
      },
    })

    const server = Object.values(template.Resources).find(
      (resource: any) => resource.Type === 'AWS::Transfer::Server',
    ) as any
    const user = Object.values(template.Resources).find(
      (resource: any) => resource.Type === 'AWS::Transfer::User',
    ) as any

    expect(server.Properties.Protocols).toEqual(['SFTP'])
    expect(server.Properties.IdentityProviderType).toBe('SERVICE_MANAGED')
    expect(user.Properties.HomeDirectory).toBe('/my-app-production-uploads/deploy')
    expect(template.Outputs.SftpEndpoint).toBeDefined()
  })

  it('provisions an EFS-backed SFTP server on a file system from the same stack', () => {
    const template = generate({
      ...baseConfig,
      infrastructure: {
        ...baseConfig.infrastructure!,
        fileSystem: {
          uploads: { encrypted: true },
        },
        sftp: {
          storage: {
            type: 'efs',
            fileSystem: 'uploads',
            posixProfile: { uid: 1000, gid: 1000 },
          },
          users: {
            deploy: { sshPublicKeys: ['ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITest'] },
          },
        },
      },
    })

    const server = Object.values(template.Resources).find(
      (resource: any) => resource.Type === 'AWS::Transfer::Server',
    ) as any
    const user = Object.values(template.Resources).find(
      (resource: any) => resource.Type === 'AWS::Transfer::User',
    ) as any

    expect(server.Properties.Domain).toBe('EFS')
    expect(user.Properties.PosixProfile).toEqual({ Uid: 1000, Gid: 1000 })
    expect(user.Properties.HomeDirectory).toEqual({
      'Fn::Sub': ['/${FileSystemId}/deploy', { FileSystemId: { Ref: 'MyAppUploadsProductionEfs' } }],
    })
    // The referenced file system is generated by this stack, not assumed to exist.
    expect(template.Resources.MyAppUploadsProductionEfs?.Type).toBe('AWS::EFS::FileSystem')
    expect(template.Outputs.SftpStorageDomain.Value).toBe('EFS')
  })

  it('points an SFTP server at a bucket generated from infrastructure.storage', () => {
    const template = generate({
      ...baseConfig,
      infrastructure: {
        ...baseConfig.infrastructure!,
        storage: {
          uploads: {},
        },
        sftp: {
          storage: { type: 's3', storageBucket: 'uploads' },
          users: {
            deploy: { sshPublicKeys: ['ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITest'] },
          },
        },
      },
    })

    const user = Object.values(template.Resources).find(
      (resource: any) => resource.Type === 'AWS::Transfer::User',
    ) as any

    expect(user.Properties.HomeDirectory).toBe('/my-app-production-uploads/deploy')
    expect(template.Outputs.uploadsBucketName).toBeDefined()
    expect(template.Outputs.SftpStorageDomain.Value).toBe('S3')
  })

  it('rejects SFTP storage references that name no configured resource', () => {
    expect(() =>
      generate({
        ...baseConfig,
        infrastructure: {
          ...baseConfig.infrastructure!,
          sftp: {
            storage: { type: 'efs', fileSystem: 'missing' },
            users: { deploy: { sshPublicKeys: ['ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITest'] } },
          },
        },
      }),
    ).toThrow(/infrastructure\.fileSystem/)
  })

  it('honors infrastructure.api.port for the public API CloudFront origin', () => {
    const template = generate({
      ...baseConfig,
      sites: {
        public: {
          domain: 'my-app.example.com',
          root: 'dist',
        },
      },
      infrastructure: {
        ...baseConfig.infrastructure!,
        api: { port: 4010 },
        storage: {
          public: {
            website: {
              indexDocument: 'index.html',
              errorDocument: 'index.html',
            },
          },
        },
        ssl: {
          enabled: true,
          certificateArn: 'arn:aws:acm:us-east-1:123456789012:certificate/test',
        },
      },
    })

    const sg = Object.values(template.Resources).find((r: any) => r.Type === 'AWS::EC2::SecurityGroup') as any
    const distribution = Object.values(template.Resources).find(
      (r: any) => r.Type === 'AWS::CloudFront::Distribution',
    ) as any
    const ingressPorts = (sg.Properties.SecurityGroupIngress as any[]).map((i) => i.FromPort)
    const apiOrigin = distribution.Properties.DistributionConfig.Origins.find((origin: any) =>
      String(origin.Id).includes('-api'),
    )

    expect(ingressPorts).toContain(4010)
    expect(apiOrigin.CustomOriginConfig.HTTPPort).toBe(4010)
  })

  it('mounts docs and blog website buckets under the public CloudFront distribution', () => {
    const template = generate({
      ...baseConfig,
      sites: {
        public: {
          domain: 'my-app.example.com',
          root: 'dist',
        },
      },
      infrastructure: {
        ...baseConfig.infrastructure!,
        storage: {
          public: {
            website: {
              indexDocument: 'index.html',
              errorDocument: '404.html',
            },
          },
          docs: {
            website: {
              indexDocument: 'index.html',
              errorDocument: '404.html',
            },
            path: '/docs',
            pathRewriteStyle: 'flat',
          },
          blog: {
            website: {
              indexDocument: 'index.html',
              errorDocument: '404.html',
            },
            mountPath: '/blog',
          },
        },
        ssl: {
          enabled: true,
          certificateArn: 'arn:aws:acm:us-east-1:123456789012:certificate/test',
        },
      },
    })

    const distributions = Object.values(template.Resources).filter(
      (r: any) => r.Type === 'AWS::CloudFront::Distribution',
    ) as any[]
    expect(distributions).toHaveLength(1)

    const distributionConfig = distributions[0].Properties.DistributionConfig
    expect(distributionConfig.Aliases).toEqual(['my-app.example.com'])
    expect(distributionConfig.Aliases).not.toContain('docs.my-app.example.com')
    expect(distributionConfig.Aliases).not.toContain('blog.my-app.example.com')

    const origins = distributionConfig.Origins.map((origin: any) => origin.Id)
    expect(origins).toContain('S3-my-app-production-public')
    expect(origins).toContain('S3-my-app-production-docs')
    expect(origins).toContain('S3-my-app-production-blog')

    const pathPatterns = distributionConfig.CacheBehaviors.map((behavior: any) => behavior.PathPattern)
    expect(pathPatterns).toContain('/docs')
    expect(pathPatterns).toContain('/docs/*')
    expect(pathPatterns).toContain('/blog')
    expect(pathPatterns).toContain('/blog/*')

    const functions = Object.values(template.Resources).filter(
      (r: any) => r.Type === 'AWS::CloudFront::Function',
    ) as any[]
    expect(
      functions.some(
        (fn: any) =>
          fn.Properties.FunctionCode.includes('var rewriteStyle = "flat"') &&
          fn.Properties.FunctionCode.includes(`uri + '.html'`),
      ),
    ).toBe(true)
    expect(
      functions.some(
        (fn: any) =>
          fn.Properties.FunctionCode.includes('var rewriteStyle = "directory"') &&
          fn.Properties.FunctionCode.includes(`uri + '/index.html'`),
      ),
    ).toBe(true)

    const recordNames = Object.values(template.Resources)
      .filter((r: any) => r.Type === 'AWS::Route53::RecordSet')
      .map((r: any) => r.Properties.Name)
    expect(recordNames).toContain('my-app.example.com')
    expect(recordNames).not.toContain('docs.my-app.example.com')
    expect(recordNames).not.toContain('blog.my-app.example.com')
  })

  it('refers to a mounted bucket by the logical id the bucket has', () => {
    // The mounted buckets' policies and the distribution used an id built
    // from `{slug}-{env}-s3-{name}`, which no bucket in the template had:
    // CloudFormation rejects a template with an unresolved reference.
    const template = generate({
      ...baseConfig,
      sites: { public: { domain: 'my-app.example.com', root: 'dist' } },
      infrastructure: {
        ...baseConfig.infrastructure!,
        storage: {
          public: { website: true },
          docs: { website: true, path: '/docs' },
          // An explicit physical name decides the logical id too.
          blog: { website: true, mountPath: '/blog', bucket: 'my-app-blog-pages' },
        },
        ssl: { enabled: true, certificateArn: 'arn:aws:acm:us-east-1:123456789012:certificate/test' },
      },
    })

    const ids = new Set(Object.keys(template.Resources))
    const known = (id: string): boolean => ids.has(id) || id.startsWith('AWS::') || id in (template.Parameters ?? {})
    const unresolved = new Set<string>()
    const walk = (value: any): void => {
      if (Array.isArray(value)) return value.forEach(walk)
      if (!value || typeof value !== 'object') return
      if (typeof value.Ref === 'string' && !known(value.Ref)) unresolved.add(value.Ref)
      if (Array.isArray(value['Fn::GetAtt']) && !known(value['Fn::GetAtt'][0])) unresolved.add(value['Fn::GetAtt'][0])
      Object.values(value).forEach(walk)
    }
    walk(template.Resources)
    for (const resource of Object.values(template.Resources) as any[]) {
      for (const dependency of [resource.DependsOn ?? []].flat())
        if (!known(dependency)) unresolved.add(dependency)
    }
    expect([...unresolved]).toEqual([])

    const bucketId = (name: string): string =>
      Object.entries(template.Resources).find(([, r]: [string, any]) => r.Type === 'AWS::S3::Bucket' && r.Properties.BucketName === name)![0]
    const policyBuckets = Object.values(template.Resources)
      .filter((r: any) => r.Type === 'AWS::S3::BucketPolicy')
      .map((r: any) => r.Properties.Bucket.Ref)
    expect(policyBuckets).toContain(bucketId('my-app-production-docs'))
    expect(policyBuckets).toContain(bucketId('my-app-blog-pages'))
  })

  it('reopens port 22 when compute.allowSsh is explicitly true', () => {
    const template = generate({
      ...baseConfig,
      infrastructure: {
        ...baseConfig.infrastructure!,
        compute: {
          ...baseConfig.infrastructure!.compute!,
          allowSsh: true,
        },
      },
    })

    const sg = Object.values(template.Resources).find((r: any) => r.Type === 'AWS::EC2::SecurityGroup') as any
    const ingressPorts = (sg.Properties.SecurityGroupIngress as any[]).map((i) => i.FromPort)

    expect(ingressPorts).toContain(22)
    expect(ingressPorts).toContain(80)
    expect(ingressPorts).toContain(443)
  })

  it('does NOT provision the EC2 stack when infrastructure.compute is absent', () => {
    const staticConfig: CloudConfig = {
      ...baseConfig,
      infrastructure: {
        // no compute → static mode, no EC2
        dns: baseConfig.infrastructure!.dns,
      },
    }
    const template = generate(staticConfig)

    const ec2 = Object.values(template.Resources).find((r: any) => r.Type === 'AWS::EC2::Instance')
    const deployBucket = Object.values(template.Resources).find(
      (r: any) => r.Type === 'AWS::S3::Bucket' && r.Properties?.BucketName === 'my-app-production-deploy',
    )
    expect(ec2).toBeUndefined()
    expect(deployBucket).toBeUndefined()
  })
})

describe('InfrastructureGenerator: per-environment compute deep-merge', () => {
  it('merges environments.<env>.infrastructure.compute field-by-field instead of replacing', () => {
    const config: CloudConfig = {
      project: { name: 'My App', slug: 'my-app', region: 'us-east-1' },
      environments: {
        production: {
          type: 'production',
          infrastructure: {
            compute: { size: 'large' as any },
          },
        },
        staging: { type: 'staging' },
      },
      sites: {
        web: {
          domain: 'my-app.example.com',
          root: '.output',
          start: 'bun run server.ts',
          port: 3000,
        },
      },
      infrastructure: {
        compute: {
          size: 'small' as any,
          runtime: 'bun',
          systemPackages: ['sqlite'],
        },
        dns: {
          provider: 'route53',
          hostedZoneId: 'Z01234567890ABC',
          domain: 'my-app.example.com',
        },
      },
    }

    // Production override changes size; runtime + systemPackages should be inherited
    // from the top-level defaults (no replacement).
    const prodTemplate = generate(config, 'production')
    const prodInstance = Object.values(prodTemplate.Resources).find((r: any) => r.Type === 'AWS::EC2::Instance') as any

    // 'large' resolves to a different instance type than 'small'
    expect(prodInstance.Properties.InstanceType).not.toBe('t3.small')

    // Staging uses defaults entirely
    const stagingTemplate = generate(config, 'staging')
    const stagingInstance = Object.values(stagingTemplate.Resources).find(
      (r: any) => r.Type === 'AWS::EC2::Instance',
    ) as any

    expect(stagingInstance.Properties.InstanceType).toBe('t3.small')
  })
})

describe('compute.appUpdates', () => {
  /** Pull the decoded UserData off whichever EC2 instance the template defines. */
  function userDataOf(template: any): string {
    const instance: any = Object.values(template.Resources)
      .find((r: any) => r.Type === 'AWS::EC2::Instance')
    const encoded = instance?.Properties?.UserData
    const raw = encoded?.['Fn::Base64'] ?? encoded
    return typeof raw === 'string' ? raw : JSON.stringify(raw)
  }

  it('renders the updater units into the instance UserData', () => {
    const template = generate({
      ...baseConfig,
      infrastructure: {
        ...baseConfig.infrastructure,
        compute: {
          ...baseConfig.infrastructure!.compute,
          appUpdates: [{ service: 'mail', binary: '/opt/mail/mail-server' }],
        },
      },
    })
    const userData = userDataOf(template)

    // The whole point of the feature: a project declares two facts and the
    // boot script carries the service, the timer and the enable.
    expect(userData).toContain('/etc/systemd/system/mail-upgrade.service')
    expect(userData).toContain('/etc/systemd/system/mail-upgrade.timer')
    expect(userData).toContain('systemctl enable --now mail-upgrade.timer')
    expect(userData).toContain('/opt/mail/mail-server upgrade --path /opt/mail/mail-server --service mail')
    // Appended to the bootstrap, not instead of it.
    expect(userData).toContain('#!/bin/bash')
  })

  it('leaves UserData untouched when no tools are declared', () => {
    const userData = userDataOf(generate(baseConfig))
    expect(userData).not.toContain('-upgrade.timer')
    expect(userData).toContain('#!/bin/bash')
  })
})

describe('stack alarms that name no metric', () => {
  const alarmsOf = (template: any) => Object.values(template.Resources).filter((resource: any) => resource.Type === 'AWS::CloudWatch::Alarm') as any[]

  it('watch EC2 CPU in server mode, not Lambda errors', () => {
    const template = generate({ ...baseConfig, infrastructure: { ...baseConfig.infrastructure, monitoring: { alarms: { busy: { threshold: 90 } } } } })
    const [alarm] = alarmsOf(template)
    expect(alarm.Properties.Namespace).toBe('AWS/EC2')
    expect(alarm.Properties.MetricName).toBe('CPUUtilization')
  })

  it('keep the Lambda default in serverless mode and an explicit namespace everywhere', () => {
    const serverless = generate({ ...baseConfig, mode: 'serverless', infrastructure: { monitoring: { alarms: { errors: { threshold: 1 } } } } } as CloudConfig)
    expect(alarmsOf(serverless)[0].Properties.Namespace).toBe('AWS/Lambda')
    const explicit = generate({ ...baseConfig, infrastructure: { ...baseConfig.infrastructure, monitoring: { alarms: { q: { threshold: 5, namespace: 'AWS/SQS', metricName: 'ApproximateNumberOfMessagesVisible' } } } } })
    expect(alarmsOf(explicit)[0].Properties.Namespace).toBe('AWS/SQS')
  })
})
