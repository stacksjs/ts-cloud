import type { BunPressConfig } from '@stacksjs/bunpress'

const config: BunPressConfig = {
  name: 'ts-cloud',
  description: 'Infrastructure as Code for TypeScript',
  url: 'https://ts-cloud.stacksjs.com',

  theme: 'vitepress',

  themeConfig: {
    colors: {
      primary: '#f97316',
    },
  },

  cloud: {
    driver: 'aws',
    region: 'us-east-1',
    domain: 'ts-cloud.stacksjs.com',
    subdomain: 'ts-cloud',
    baseDomain: 'stacksjs.com',
  },

  sidebar: [
    {
      text: 'Introduction',
      items: [
        { text: 'Overview', link: '/' },
        { text: 'Why ts-cloud', link: '/intro' },
      ],
    },
    {
      text: 'Getting Started',
      items: [
        { text: 'Installation', link: '/install' },
        { text: 'Quick Start', link: '/guide/getting-started' },
        { text: 'Configuration', link: '/config' },
        { text: 'Usage', link: '/usage' },
        { text: 'CLI Reference', link: '/cli' },
      ],
    },
    {
      text: 'Guide',
      items: [
        { text: 'Cloud Providers', link: '/guide/providers' },
        { text: 'Raspberry Pi', link: '/guide/raspberry-pi' },
        { text: 'Deployment', link: '/guide/deployment' },
      ],
    },
    {
      text: 'Features',
      items: [
        { text: 'AWS Resources', link: '/features/aws' },
        { text: 'AWS Hardening', link: '/features/aws-hardening' },
        { text: 'Serverless (Vapor replacement)', link: '/features/serverless' },
        { text: 'Laravel (Forge replacement)', link: '/features/laravel' },
        { text: 'Dashboard & Collaborators', link: '/features/dashboard-collaborators' },
        { text: 'State Management', link: '/features/state' },
        { text: 'Multi-Region', link: '/features/multi-region' },
        { text: 'Environments', link: '/features/environments' },
        { text: 'SFTP File Transfer', link: '/features/sftp' },
        { text: 'Remote Run', link: '/features/remote-run' },
        { text: 'Mail Server', link: '/features/mail' },
        { text: 'Cost Analysis', link: '/features/cost' },
        { text: 'Security Scanning', link: '/features/security' },
        { text: 'CDN over Hetzner', link: '/features/cdn-hetzner-origin' },
        { text: 'CDN Origin Failover', link: '/features/cdn-origin-failover' },
        { text: 'Cloudflare', link: '/features/cloudflare' },
      ],
    },
    {
      text: 'Advanced',
      items: [
        { text: 'Custom Providers', link: '/advanced/providers' },
        { text: 'Resource Dependencies', link: '/advanced/dependencies' },
        { text: 'Rollback Strategies', link: '/advanced/rollback' },
        { text: 'CI/CD Integration', link: '/advanced/cicd' },
      ],
    },
    {
      text: 'Community',
      items: [
        { text: 'Team', link: '/team' },
        { text: 'Sponsors', link: '/sponsors' },
        { text: 'Partners', link: '/partners' },
        { text: 'Showcase', link: '/showcase' },
        { text: 'Stargazers', link: '/stargazers' },
      ],
    },
    {
      text: 'Other',
      items: [
        { text: 'License', link: '/license' },
        { text: 'Postcardware', link: '/postcardware' },
      ],
    },
  ],

  navbar: [
    { text: 'Home', link: '/' },
    { text: 'Guide', link: '/guide/getting-started' },
    { text: 'Features', link: '/features/aws' },
    { text: 'Advanced', link: '/advanced/providers' },
    { text: 'GitHub', link: 'https://github.com/stacksjs/ts-cloud' },
  ],

  socialLinks: [
    { icon: 'github', link: 'https://github.com/stacksjs/ts-cloud' },
    { icon: 'discord', link: 'https://discord.gg/stacksjs' },
    { icon: 'twitter', link: 'https://twitter.com/stacksjs' },
  ],
}

export default config
