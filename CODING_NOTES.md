# Okeygame Dev Notes

Current main goal:
- Remove reliance on finish buttons.
- Classic finish should happen by dragging the final tile to the center/table finish area.
- Keep normal discard via the player's own discard area.

Recent implemented features:
- Public `/@username` profile pages, match history, points, friends.
- 101 distribution fixed to 22/21.
- 12-13-1 classic wrap support.
- Rack layout localStorage restore after F5.
- 101 opened meld board and adding selected tiles to opened melds.
- Turn timers with automatic timeout discard.
- AFK AI mode and AI-seat join requests.

Important verification commands:
- `cd client && npm run build`
- `cd server && node testModes.js`
- `node --check server/index.js`
- `node --check server/game/Game.js`
