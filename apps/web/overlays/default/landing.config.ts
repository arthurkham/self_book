// Default overlay shipped with core. A client overlay (`selfbook-client-<slug>`) has the
// same files; the build picks one via OVERLAY_PATH (see README, "Client overlays").
import './theme.css';

import type { LandingConfig } from '@/landing/types';

import hero from './assets/hero.svg';
import logo from './assets/logo.svg';
import { privacyTemplate } from './privacy-template';

const config: LandingConfig = {
  blocks: ['hero', 'about', 'services', 'contact'],
  logo,
  hero: { image: hero },
  privacyTemplate,
};

export default config;
