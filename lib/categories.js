// Fixed taxonomy. Changing CATEGORIES means existing rows keep their old value
// until re-categorized, so treat additions as cheap and renames as expensive.

const CATEGORIES = [
  'Dev',
  'AI',
  'Design',
  'Business',
  'Video',
  'Reading',
  'Tools',
  'Finance',
  'Personal',
  'Astrology',
  'Other',
];

const FALLBACK_CATEGORY = 'Other';

const ZODIAC = [
  'Aries',
  'Taurus',
  'Gemini',
  'Cancer',
  'Leo',
  'Virgo',
  'Libra',
  'Scorpio',
  'Sagittarius',
  'Capricorn',
  'Aquarius',
  'Pisces',
];

// Astrological glyphs, used as the sidebar's index marks. Unicode, no icon font.
//
// Each carries a trailing U+FE0E (variation selector-15) forcing *text*
// presentation. Without it browsers pick an emoji font and these render as
// coloured boxes instead of typographic marks.
const VS_TEXT = '︎';

const ZODIAC_GLYPHS = {
  Aries: `♈${VS_TEXT}`,
  Taurus: `♉${VS_TEXT}`,
  Gemini: `♊${VS_TEXT}`,
  Cancer: `♋${VS_TEXT}`,
  Leo: `♌${VS_TEXT}`,
  Virgo: `♍${VS_TEXT}`,
  Libra: `♎${VS_TEXT}`,
  Scorpio: `♏${VS_TEXT}`,
  Sagittarius: `♐${VS_TEXT}`,
  Capricorn: `♑${VS_TEXT}`,
  Aquarius: `♒${VS_TEXT}`,
  Pisces: `♓${VS_TEXT}`,
};

// Vedic sources name signs in Sanskrit. Without this mapping most ZodiacReads
// source material would come back with an empty zodiac field.
const SANSKRIT_SIGNS = {
  Mesha: 'Aries',
  Vrishabha: 'Taurus',
  Mithuna: 'Gemini',
  Karka: 'Cancer',
  Simha: 'Leo',
  Kanya: 'Virgo',
  Tula: 'Libra',
  Vrishchika: 'Scorpio',
  Dhanu: 'Sagittarius',
  Makara: 'Capricorn',
  Kumbha: 'Aquarius',
  Meena: 'Pisces',
};

// Nakshatras that straddle two signs are assigned to the sign holding the
// majority of their span. Close enough for grouping source material.
const NAKSHATRA_SIGNS = {
  Ashwini: 'Aries',
  Bharani: 'Aries',
  Krittika: 'Taurus',
  Rohini: 'Taurus',
  Mrigashira: 'Taurus',
  Ardra: 'Gemini',
  Punarvasu: 'Gemini',
  Pushya: 'Cancer',
  Ashlesha: 'Cancer',
  Magha: 'Leo',
  'Purva Phalguni': 'Leo',
  'Uttara Phalguni': 'Virgo',
  Hasta: 'Virgo',
  Chitra: 'Libra',
  Swati: 'Libra',
  Vishakha: 'Libra',
  Anuradha: 'Scorpio',
  Jyeshtha: 'Scorpio',
  Mula: 'Sagittarius',
  'Purva Ashadha': 'Sagittarius',
  'Uttara Ashadha': 'Capricorn',
  Shravana: 'Capricorn',
  Dhanishta: 'Aquarius',
  Shatabhisha: 'Aquarius',
  'Purva Bhadrapada': 'Pisces',
  'Uttara Bhadrapada': 'Pisces',
  Revati: 'Pisces',
};

module.exports = {
  CATEGORIES,
  FALLBACK_CATEGORY,
  ZODIAC,
  ZODIAC_GLYPHS,
  SANSKRIT_SIGNS,
  NAKSHATRA_SIGNS,
};
