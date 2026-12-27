export type CloudProviderId = 'aws' | 'gcp' | 'hetzner' | 'cloudflare' | 'backblaze' | 'digitalocean' | 'wasabi' | 'ssh'

export interface CloudRegionLocation {
  provider: CloudProviderId
  region: string
  label: string
  city: string
  country: string
  residency: 'NA' | 'EU' | 'APAC' | 'SA' | 'ME' | 'AF' | 'GLOBAL'
  lat: number
  lon: number
}

export const CLOUD_REGIONS: CloudRegionLocation[] = [
  // AWS
  { provider: 'aws', region: 'us-east-1', label: 'US East (N. Virginia)', city: 'Ashburn', country: 'US', residency: 'NA', lat: 39.0438, lon: -77.4874 },
  { provider: 'aws', region: 'us-east-2', label: 'US East (Ohio)', city: 'Columbus', country: 'US', residency: 'NA', lat: 39.9612, lon: -82.9988 },
  { provider: 'aws', region: 'us-west-1', label: 'US West (N. California)', city: 'San Jose', country: 'US', residency: 'NA', lat: 37.3382, lon: -121.8863 },
  { provider: 'aws', region: 'us-west-2', label: 'US West (Oregon)', city: 'Boardman', country: 'US', residency: 'NA', lat: 45.8399, lon: -119.7006 },
  { provider: 'aws', region: 'ca-central-1', label: 'Canada (Central)', city: 'Montreal', country: 'CA', residency: 'NA', lat: 45.5017, lon: -73.5673 },
  { provider: 'aws', region: 'eu-west-1', label: 'Europe (Ireland)', city: 'Dublin', country: 'IE', residency: 'EU', lat: 53.3498, lon: -6.2603 },
  { provider: 'aws', region: 'eu-west-2', label: 'Europe (London)', city: 'London', country: 'GB', residency: 'EU', lat: 51.5074, lon: -0.1278 },
  { provider: 'aws', region: 'eu-west-3', label: 'Europe (Paris)', city: 'Paris', country: 'FR', residency: 'EU', lat: 48.8566, lon: 2.3522 },
  { provider: 'aws', region: 'eu-central-1', label: 'Europe (Frankfurt)', city: 'Frankfurt', country: 'DE', residency: 'EU', lat: 50.1109, lon: 8.6821 },
  { provider: 'aws', region: 'eu-central-2', label: 'Europe (Zurich)', city: 'Zurich', country: 'CH', residency: 'EU', lat: 47.3769, lon: 8.5417 },
  { provider: 'aws', region: 'eu-north-1', label: 'Europe (Stockholm)', city: 'Stockholm', country: 'SE', residency: 'EU', lat: 59.3293, lon: 18.0686 },
  { provider: 'aws', region: 'ap-southeast-1', label: 'Asia Pacific (Singapore)', city: 'Singapore', country: 'SG', residency: 'APAC', lat: 1.3521, lon: 103.8198 },
  { provider: 'aws', region: 'ap-southeast-2', label: 'Asia Pacific (Sydney)', city: 'Sydney', country: 'AU', residency: 'APAC', lat: -33.8688, lon: 151.2093 },
  { provider: 'aws', region: 'ap-northeast-1', label: 'Asia Pacific (Tokyo)', city: 'Tokyo', country: 'JP', residency: 'APAC', lat: 35.6762, lon: 139.6503 },
  { provider: 'aws', region: 'ap-south-1', label: 'Asia Pacific (Mumbai)', city: 'Mumbai', country: 'IN', residency: 'APAC', lat: 19.076, lon: 72.8777 },
  { provider: 'aws', region: 'sa-east-1', label: 'South America (Sao Paulo)', city: 'Sao Paulo', country: 'BR', residency: 'SA', lat: -23.5505, lon: -46.6333 },

  // Google Cloud (GCP)
  { provider: 'gcp', region: 'us-central1', label: 'Iowa (us-central1)', city: 'Council Bluffs', country: 'US', residency: 'NA', lat: 41.2619, lon: -95.8608 },
  { provider: 'gcp', region: 'us-east1', label: 'South Carolina (us-east1)', city: 'Moncks Corner', country: 'US', residency: 'NA', lat: 33.196, lon: -80.0131 },
  { provider: 'gcp', region: 'us-east4', label: 'N. Virginia (us-east4)', city: 'Ashburn', country: 'US', residency: 'NA', lat: 39.0438, lon: -77.4874 },
  { provider: 'gcp', region: 'us-west1', label: 'Oregon (us-west1)', city: 'The Dalles', country: 'US', residency: 'NA', lat: 45.5946, lon: -121.1787 },
  { provider: 'gcp', region: 'us-west4', label: 'Las Vegas (us-west4)', city: 'Las Vegas', country: 'US', residency: 'NA', lat: 36.1699, lon: -115.1398 },
  { provider: 'gcp', region: 'northamerica-northeast1', label: 'Montreal', city: 'Montreal', country: 'CA', residency: 'NA', lat: 45.5017, lon: -73.5673 },
  { provider: 'gcp', region: 'europe-west1', label: 'Belgium (europe-west1)', city: 'St. Ghislain', country: 'BE', residency: 'EU', lat: 50.4494, lon: 3.8189 },
  { provider: 'gcp', region: 'europe-west2', label: 'London (europe-west2)', city: 'London', country: 'GB', residency: 'EU', lat: 51.5074, lon: -0.1278 },
  { provider: 'gcp', region: 'europe-west3', label: 'Frankfurt (europe-west3)', city: 'Frankfurt', country: 'DE', residency: 'EU', lat: 50.1109, lon: 8.6821 },
  { provider: 'gcp', region: 'europe-west4', label: 'Netherlands (europe-west4)', city: 'Eemshaven', country: 'NL', residency: 'EU', lat: 53.4386, lon: 6.8355 },
  { provider: 'gcp', region: 'europe-north1', label: 'Finland (europe-north1)', city: 'Hamina', country: 'FI', residency: 'EU', lat: 60.5693, lon: 27.1878 },
  { provider: 'gcp', region: 'asia-east1', label: 'Taiwan (asia-east1)', city: 'Changhua', country: 'TW', residency: 'APAC', lat: 24.0518, lon: 120.5161 },
  { provider: 'gcp', region: 'asia-northeast1', label: 'Tokyo (asia-northeast1)', city: 'Tokyo', country: 'JP', residency: 'APAC', lat: 35.6762, lon: 139.6503 },
  { provider: 'gcp', region: 'asia-southeast1', label: 'Singapore (asia-southeast1)', city: 'Singapore', country: 'SG', residency: 'APAC', lat: 1.3521, lon: 103.8198 },
  { provider: 'gcp', region: 'australia-southeast1', label: 'Sydney (australia-southeast1)', city: 'Sydney', country: 'AU', residency: 'APAC', lat: -33.8688, lon: 151.2093 },
  { provider: 'gcp', region: 'us', label: 'US Multi-Region', city: 'Central US', country: 'US', residency: 'NA', lat: 39.8283, lon: -98.5795 },
  { provider: 'gcp', region: 'eu', label: 'EU Multi-Region', city: 'Central EU', country: 'DE', residency: 'EU', lat: 50.1109, lon: 8.6821 },

  // Hetzner Cloud & Object Storage
  { provider: 'hetzner', region: 'fsn1', label: 'Falkenstein (fsn1)', city: 'Falkenstein', country: 'DE', residency: 'EU', lat: 50.4779, lon: 12.3713 },
  { provider: 'hetzner', region: 'nbg1', label: 'Nuremberg (nbg1)', city: 'Nuremberg', country: 'DE', residency: 'EU', lat: 49.4521, lon: 11.0767 },
  { provider: 'hetzner', region: 'hel1', label: 'Helsinki (hel1)', city: 'Helsinki', country: 'FI', residency: 'EU', lat: 60.1699, lon: 24.9384 },
  { provider: 'hetzner', region: 'ash', label: 'Ashburn (ash)', city: 'Ashburn', country: 'US', residency: 'NA', lat: 39.0438, lon: -77.4874 },
  { provider: 'hetzner', region: 'hil', label: 'Hillsboro (hil)', city: 'Hillsboro', country: 'US', residency: 'NA', lat: 45.5229, lon: -122.9898 },
  { provider: 'hetzner', region: 'sin', label: 'Singapore (sin)', city: 'Singapore', country: 'SG', residency: 'APAC', lat: 1.3521, lon: 103.8198 },

  // Cloudflare R2 / Global Edge & Backblaze B2
  { provider: 'cloudflare', region: 'auto', label: 'Cloudflare Global Edge', city: 'Global', country: 'US', residency: 'GLOBAL', lat: 37.7749, lon: -122.4194 },
  { provider: 'backblaze', region: 'us-west-004', label: 'Backblaze US West', city: 'Phoenix', country: 'US', residency: 'NA', lat: 33.4484, lon: -112.074 },
  { provider: 'backblaze', region: 'eu-central-003', label: 'Backblaze EU Central', city: 'Amsterdam', country: 'NL', residency: 'EU', lat: 52.3676, lon: 4.9041 },
]

export function getRegionLocation(provider: CloudProviderId, region: string): CloudRegionLocation | undefined {
  const normalized = region.toLowerCase().trim()
  const exact = CLOUD_REGIONS.find(r => r.provider === provider && r.region.toLowerCase() === normalized)
  if (exact) return exact
  // Strip GCP zone suffix (e.g. `us-central1-a` -> `us-central1`)
  const zoneTrimmed = normalized.replace(/-[a-z]$/, '')
  return CLOUD_REGIONS.find(r => r.provider === provider && r.region.toLowerCase() === zoneTrimmed)
    || CLOUD_REGIONS.find(r => r.region.toLowerCase() === normalized)
}
