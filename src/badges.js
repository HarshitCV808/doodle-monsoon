// Badges: earned from what a finished ward reports (a ward-job badge reads the same star, so they never disagree) (game.js finish()), kept in localStorage as a list of ids.
// Each one is a thing worth doing in the real city too.
export const BADGES = [
  { id: 'lifeline', name: 'Lifeline', how: 'Rescue a trapped family with a ladder, boat or footbridge', test: (r) => r.groups.some((f) => f.state === 'safe' || f.state === 'roof') },
  { id: 'nobody', name: 'Nobody left behind', how: 'Finish a ward with no family caught by the flood', test: (r) => !!r.stars?.[1] },
  { id: 'master', name: 'Monsoon master', how: 'Win all 3 stars in a ward', test: (r) => !r.level.endless && !!r.stars?.every(Boolean) },
  { id: 'combo', name: 'Combo', how: 'Place two tools that work better together', test: (r) => r.combos.length > 0 },
  { id: 'lights', name: 'Lights on', how: 'Keep the Koramangala substation dry', test: (r) => r.level.id === 'koramangala' && !!r.stars?.[2] },
  { id: 'corridor', name: 'Green corridor', how: 'Keep the ambulance road open at Silk Board', test: (r) => r.level.id === 'silkboard' && !!r.stars?.[2] },
  { id: 'medicine', name: 'Medicine run', how: 'Get medicine to all 3 Bellandur towers', test: (r) => r.level.id === 'bellandur' && !!r.stars?.[2] },
  { id: 'chaser', name: 'Storm chaser', how: 'Hold the hospital for 2 minutes in the endless storm', test: (r) => !!r.level.endless && r.time >= 120 },
];

// the badges this result earns that the player doesn't have yet
export const newBadges = (r, have) => BADGES.filter((b) => !have.includes(b.id) && b.test(r));
