import type {
  CurrentSoftwareReleaseArtifact,
  ResolvedSoftwareReleaseCatalog,
} from '../../domain/types/UpdatesTypes'

import type { SoftwareReleaseSource } from './DesktopUpdateService'

import {
  type FeedOptions,
  HostReleaseFeedServer,
} from '@velaros-ai/host-runtime/HostReleaseFeedServer'

export class ReleaseFeedServer extends HostReleaseFeedServer<CurrentSoftwareReleaseArtifact> {
  public constructor(
    source: SoftwareReleaseSource,
    releases: ResolvedSoftwareReleaseCatalog,
    ...options: FeedOptions<CurrentSoftwareReleaseArtifact>
  ) {
    super(
      releases.catalog.artifacts,
      (artifact, init) =>
        source.fetchSoftwareReleaseArtifact({ baseUrl: releases.baseUrl, artifact }, init),
      ...options
    )
  }
}
