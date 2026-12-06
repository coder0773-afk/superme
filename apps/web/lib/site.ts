export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
export const SITE_HOST = new URL(SITE_URL).host;
export const API_INTERNAL = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';
export const PLUS_PRICE = 365;
export const EXAMPLE_HANDLE = 'oliver-grant';
export const EXAMPLE_STORY = 'Hi, I’m Sofia Martins from Lisbon, Portugal. I tell Portugal’s food stories — home kitchens, street food and the people behind them. I’ve been creating for about 6 years and have around 1.4M followers on YouTube (youtube.com/@sofiaeatstheworld) and Instagram (@sofiaeatstheworld on Instagram). I studied journalism at the University of Lisbon. Off camera I love backpacking, home cooking and volunteering at community kitchens. I’m open to brand partnerships with food and travel brands, collaborations with other creators, and media interviews. I speak Portuguese, English and Spanish. Reach me at collabs@sofiaeats.com.';
