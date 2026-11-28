import type { CertificatesRepository } from "../certificates/repository.js";
import type { CertificatesService } from "../certificates/service.js";
import type { IssuanceEventsClient } from "./issuance-client.js";

export class RebuildService {
  constructor(
    private readonly certificatesRepo: CertificatesRepository,
    private readonly certificatesService: CertificatesService,
    private readonly issuanceClient: IssuanceEventsClient,
  ) {}

  async rebuildFromIssuance(): Promise<{ replayed: number }> {
    await this.certificatesRepo.truncate();
    await this.certificatesService.flushCertCache();

    let cursor: string | null = null;
    let replayed = 0;

    do {
      const page = await this.issuanceClient.fetchEventsPage(cursor);
      for (const event of page.events) {
        await this.certificatesService.replayEvent(event);
        replayed += 1;
      }
      cursor = page.nextCursor;
    } while (cursor !== null);

    return { replayed };
  }
}
