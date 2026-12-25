export type ChannelCategory =
  | 'Bangla'
  | 'News'
  | 'Sports'
  | 'Movies'
  | 'Entertainment'
  | 'Kids'
  | 'Documentary'
  | 'Islamic'
  | 'Music'
  | 'International';

export type StreamKind = 'hls' | 'video' | 'embed';

export type SiteCategory =
  | 'Primary Portal'
  | 'Live TV'
  | 'Movies & Series'
  | 'FTP Storage'
  | 'Emby / Jellyfin'
  | 'IPTV Playlist'
  | 'Directory';

export type ReachabilityStatus = 'checking' | 'working' | 'slow' | 'unreachable' | 'unknown';

export interface ReachabilityResult {
  status: ReachabilityStatus;
  latencyMs?: number;
  segmentMs?: number;
  consecutiveOk?: number;
  consecutiveFail?: number;
  uptimePct?: number;
  healthyLongtime?: boolean;
  autoOff?: boolean;
  checkedAt?: number;
  source?: 'browser' | 'server';
}

export interface FeaturedLineup {
  sports: string[];
  indian: string[];
  kids: string[];
  documentary: string[];
  islamic: string[];
  updatedAt: number;
}

export interface TVChannel {
  id: string;
  number: number;
  name: string;
  category: ChannelCategory;
  streamUrl: string;
  backupUrl?: string;
  kind: StreamKind;
  quality: 'HD' | 'FHD' | 'SD' | '4K';
  language: string;
  sourceName: string;
  isPrimary?: boolean;
  isFeatured?: boolean;
  isActive: boolean;
  logoText?: string;
  logoUrl?: string;
  accentHex?: string;
  downloadable?: boolean;
  description?: string;
  order?: number;
  playlistId?: string;
}

export interface BdixSite {
  id: string;
  name: string;
  url: string;
  backupUrls?: string[];
  category: SiteCategory;
  isp: string;
  isPrimary: boolean;
  supportsEmbed: boolean;
  isBdixOnly: boolean;
  description: string;
  tags: string[];
  logoUrl?: string;
  isActive: boolean;
  order?: number;
}

export interface ApkReleaseConfig {
  appName: string;
  versionName: string;
  versionCode: number;
  minAndroid: string;
  githubRepoUrl: string;
  apkDownloadUrl: string;
  tvApkDownloadUrl: string;
  referenceApkFolderUrl: string;
  changelog: string;
  supportsLeanbackTv: boolean;
  updatedAt: string;
}

export type HomeSectionType =
  | 'hero'
  | 'player'
  | 'quickSwitch'
  | 'serverShowcase'
  | 'channelGrid'
  | 'spotlights'
  | 'custom';

export interface HomeSectionConfig {
  id: string;
  type: HomeSectionType;
  title: string;
  subtitle?: string;
  enabled: boolean;
  order: number;
  customBody?: string;
  customActionLabel?: string;
  customActionUrl?: string;
  customAccentHex?: string;
}

export interface FeatureFlags {
  showTvModeButton: boolean;
  showQuickSwitchRail: boolean;
  showServerShowcase: boolean;
  showSpotlights: boolean;
  showFtpTab: boolean;
  showDownloadsTab: boolean;
  showSearchBar: boolean;
  showNetworkScanner: boolean;
  showMiniPlayer: boolean;
  showFooter: boolean;
  showAnnouncement: boolean;
}

export interface M3uPlaylistSource {
  id: string;
  name: string;
  kind: 'upload' | 'url';
  fileName?: string;
  url?: string;
  channelCount: number;
  enabled: boolean;
  lastSyncedAt: string;
}

export interface AppSettings {
  primaryPortalName: string;
  autoSortReachable: boolean;
  autoCheckOnLaunch: boolean;
  defaultPlayerZoom: 'fit' | 'cover' | 'zoom125' | 'zoom150';
  m3uAutoSyncUrl: string;
  appTagline?: string;
  announcementText?: string;
  accentColor?: string;
  features?: FeatureFlags;
  homeSections?: HomeSectionConfig[];
}

export interface FanTaDatabase {
  channels: TVChannel[];
  sites: BdixSite[];
  playlists?: M3uPlaylistSource[];
  apkRelease: ApkReleaseConfig;
  settings: AppSettings;
  adminAuth?: {
    passwordHash: string;
    salt: string;
    claimedAt: string;
  };
  updatedAt: string;
}

export type ActiveTab = 'tv' | 'ftp' | 'saved' | 'admin';

export type ZoomMode = 'fit' | 'cover' | '16:9' | '4:3' | 'zoom125' | 'zoom150';

export type PlayerMode = 'inline' | 'mini' | 'max' | 'hidden';

export type MediaCatalogCategory =
  | 'Movies'
  | 'Indian Movies'
  | 'English Movies'
  | 'Web Series'
  | 'Bangla & Natok'
  | 'South Indian'
  | 'Anime & Kids'
  | 'Sports'
  | 'Live TV'
  | 'Software & Games';

export interface MediaCatalogItem {
  id: string;
  title: string;
  subtitle: string;
  category: MediaCatalogCategory;
  siteId: string;
  serverName: string;
  url: string;
  downloadUrl?: string;
  posterUrl?: string;
  year?: string;
  views?: string;
  quality?: string;
  language?: string;
  accentHex: string;
  playableDirect?: boolean;
  isLiveFetched?: boolean;
  isNew?: boolean;
  firstSeenAt?: number;
}
