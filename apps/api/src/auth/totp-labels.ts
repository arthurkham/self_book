import { Injectable } from '@nestjs/common';

import { SalonSettingsService } from '../salon/salon-settings.service';

/** How this installation is named in an authenticator app and in the recovery codes file. */
@Injectable()
export class TotpLabels {
  constructor(private readonly salon: SalonSettingsService) {}

  async issuer(): Promise<string> {
    return (await this.salon.get()).name.trim() || 'selfbook';
  }
}
