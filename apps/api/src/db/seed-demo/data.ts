// Content of the demo salon (ticket 16): realistic, Polish first, English translations.

export const DEMO_SALON = {
  name: 'Studio Urody Anna',
  description: {
    pl: 'Kameralne studio urody w sercu Krakowa. Stylizacja paznokci, rzęs i brwi oraz zabiegi na twarz — bez pośpiechu, z dbałością o każdy detal.\n\nPracujemy na sprawdzonych produktach i zawsze zaczynamy od krótkiej konsultacji.',
    en: 'A cosy beauty studio in the heart of Kraków. Nails, lashes and brows, and facial treatments — unhurried, with attention to every detail.\n\nWe use proven products and always start with a short consultation.',
  },
  address: { street: 'ul. Długa 12/3', postalCode: '31-147', city: 'Kraków', country: 'PL' },
  phone: '+48500600700',
  email: 'kontakt@studio-anna.example',
  links: {
    website: '',
    instagram: 'https://www.instagram.com/',
    facebook: 'https://www.facebook.com/',
    tiktok: '',
    map: '',
  },
};

/** Weekly hours: weekday (1 = Monday) → local from–to. Sunday closed. */
export const DEMO_HOURS: Record<number, { start: string; end: string }> = {
  1: { start: '09:00', end: '18:00' },
  2: { start: '09:00', end: '18:00' },
  3: { start: '09:00', end: '18:00' },
  4: { start: '10:00', end: '19:00' },
  5: { start: '09:00', end: '18:00' },
  6: { start: '09:00', end: '14:00' },
};

export interface DemoService {
  category: number;
  name: { pl: string; en: string };
  description: { pl: string; en: string };
  durationMin: number;
  bufferAfterMin: number;
  priceType: 'FIXED' | 'FROM' | 'ON_REQUEST';
  priceMinor: number | null;
}

export const DEMO_CATEGORIES = [
  { pl: 'Paznokcie', en: 'Nails' },
  { pl: 'Rzęsy i brwi', en: 'Lashes & brows' },
  { pl: 'Twarz', en: 'Face' },
];

export const DEMO_SERVICES: DemoService[] = [
  {
    category: 0,
    name: { pl: 'Manicure klasyczny', en: 'Classic manicure' },
    description: {
      pl: 'Opracowanie płytki i skórek, kształt, lakier klasyczny.',
      en: 'Nail and cuticle care, shaping, regular polish.',
    },
    durationMin: 45,
    bufferAfterMin: 10,
    priceType: 'FIXED',
    priceMinor: 9000,
  },
  {
    category: 0,
    name: { pl: 'Manicure hybrydowy', en: 'Gel manicure' },
    description: {
      pl: 'Trwały kolor do 3 tygodni. W cenie zdjęcie poprzedniej hybrydy.',
      en: 'Long-lasting colour for up to 3 weeks. Removal of the previous gel included.',
    },
    durationMin: 60,
    bufferAfterMin: 15,
    priceType: 'FIXED',
    priceMinor: 12000,
  },
  {
    category: 0,
    name: { pl: 'Pedicure hybrydowy', en: 'Gel pedicure' },
    description: {
      pl: 'Pielęgnacja stóp i trwały kolor. Cena zależy od stanu stóp.',
      en: 'Foot care and long-lasting colour. The price depends on the condition of the feet.',
    },
    durationMin: 75,
    bufferAfterMin: 15,
    priceType: 'FROM',
    priceMinor: 15000,
  },
  {
    category: 0,
    name: { pl: 'Przedłużanie paznokci żelem', en: 'Gel nail extensions' },
    description: {
      pl: 'Przedłużenie na szablonie, dowolny kształt i długość.',
      en: 'Extensions on forms, any shape and length.',
    },
    durationMin: 120,
    bufferAfterMin: 15,
    priceType: 'FROM',
    priceMinor: 22000,
  },
  {
    category: 1,
    name: { pl: 'Henna brwi i rzęs', en: 'Brow and lash tint' },
    description: {
      pl: 'Henna z regulacją brwi.',
      en: 'Tint with brow shaping.',
    },
    durationMin: 30,
    bufferAfterMin: 5,
    priceType: 'FIXED',
    priceMinor: 6000,
  },
  {
    category: 1,
    name: { pl: 'Laminacja brwi', en: 'Brow lamination' },
    description: {
      pl: 'Ułożenie i odżywienie brwi, efekt do 6 tygodni.',
      en: 'Shapes and nourishes the brows, lasts up to 6 weeks.',
    },
    durationMin: 45,
    bufferAfterMin: 10,
    priceType: 'FIXED',
    priceMinor: 13000,
  },
  {
    category: 1,
    name: { pl: 'Przedłużanie rzęs 1:1', en: 'Classic lash extensions' },
    description: {
      pl: 'Naturalny efekt, jedna sztuczna rzęsa na jedną naturalną.',
      en: 'A natural look: one extension per natural lash.',
    },
    durationMin: 120,
    bufferAfterMin: 15,
    priceType: 'FIXED',
    priceMinor: 25000,
  },
  {
    category: 2,
    name: { pl: 'Oczyszczanie wodorowe', en: 'Hydrogen facial' },
    description: {
      pl: 'Głębokie oczyszczanie i nawilżenie skóry twarzy.',
      en: 'Deep cleansing and hydration of the facial skin.',
    },
    durationMin: 60,
    bufferAfterMin: 15,
    priceType: 'FIXED',
    priceMinor: 18000,
  },
  {
    category: 2,
    name: { pl: 'Konsultacja kosmetologiczna', en: 'Skincare consultation' },
    description: {
      pl: 'Ocena skóry i plan zabiegów. Cena ustalana indywidualnie.',
      en: 'Skin assessment and a treatment plan. Priced individually.',
    },
    durationMin: 30,
    bufferAfterMin: 0,
    priceType: 'ON_REQUEST',
    priceMinor: null,
  },
];

export interface DemoClient {
  name: string;
  phone: string;
  email: string | null;
}

export const DEMO_CLIENTS: DemoClient[] = [
  { name: 'Anna Kowalska', phone: '+48501234567', email: 'anna.kowalska@example.com' },
  { name: 'Katarzyna Nowak', phone: '+48502345678', email: 'kasia.nowak@example.com' },
  { name: 'Magdalena Wiśniewska', phone: '+48503456789', email: null },
  { name: 'Agnieszka Wójcik', phone: '+48504567890', email: 'agnieszka.w@example.com' },
  { name: 'Joanna Kamińska', phone: '+48505678901', email: null },
  { name: 'Monika Lewandowska', phone: '+48506789012', email: 'monika.lew@example.com' },
  { name: 'Aleksandra Zielińska', phone: '+48507890123', email: null },
  { name: 'Natalia Szymańska', phone: '+48508901234', email: 'natalia.sz@example.com' },
  { name: 'Ewa Dąbrowska', phone: '+48509012345', email: null },
  { name: 'Karolina Kozłowska', phone: '+48510123456', email: 'karolina.k@example.com' },
  { name: 'Paulina Jankowska', phone: '+48511234567', email: null },
  { name: 'Marta Mazur', phone: '+48512345678', email: 'marta.mazur@example.com' },
  { name: 'Weronika Kwiatkowska', phone: '+48513456789', email: null },
  { name: 'Julia Krawczyk', phone: '+48514567890', email: 'julia.krawczyk@example.com' },
  { name: 'Tomasz Piotrowski', phone: '+48515678901', email: null },
  /** Blocked (index 15): two no-shows, then an online attempt was refused. */
  { name: 'Kamil Wróbel', phone: '+48516789012', email: null },
];

export const BLOCKED_CLIENT = 15;
export const BLOCK_REASON = 'Trzy razy nie przyszedł na wizytę bez uprzedzenia.';

export const COMMENTS = [
  'Proszę o krótkie, okrągłe paznokcie.',
  'Pierwsza wizyta, poleciła mnie koleżanka.',
  'Jeśli to możliwe, kolor nude.',
  'Mogę spóźnić się 5 minut.',
  'Wrażliwa skóra wokół oczu.',
];

export const CANCEL_REASONS = [
  'Klientka zadzwoniła — choroba.',
  'Przełożone na inny termin na prośbę klientki.',
  'Nagły wyjazd służbowy klientki.',
  '',
];
