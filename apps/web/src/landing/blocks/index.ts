import type { ComponentType } from 'react';

import type { BlockId, BlockProps } from '../types';
import { AboutBlock } from './about';
import { ContactBlock } from './contact';
import { HeroBlock } from './hero';
import { ServicesBlock } from './services';

/** Core block library (spec §13). Overlays select and order blocks by id. */
export const BLOCKS: Record<BlockId, ComponentType<BlockProps>> = {
  hero: HeroBlock,
  about: AboutBlock,
  services: ServicesBlock,
  contact: ContactBlock,
};
