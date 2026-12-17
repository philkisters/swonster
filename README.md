<p align="center">
  <img src="public/logo.png" alt="Swonster logo" width="220">
</p>

# Swonster

**Swonster** is a browser-based monster survival game inspired by 2048. Merge matching monsters to make them stronger, battle an ever-growing enemy threat, and chase a new high score. The challenge is to keep your monsters alive and survive for as many turns as possible.

Head over [here](https://philkisters.github.io/swonster/) to play your first round! 

## Core idea

Move all monsters on the board at once by using the arrow keys, WASD, or touch gestures. When two monsters of the same type and tier collide, they merge into a stronger monster with higher health and attack power.

Position matters: monsters attack adjacent opponents in the direction of movement, and surviving defenders can counterattack. Every valid move adds a new monster to the board. The timeline shows the current turn and what is coming next.

The shop first opens after the valid move when you reach 20 XP, or after the next valid move if a spell earns the XP. It occupies its own turn, without movement or a monster spawn. Its first visit is a surprise; later visits appear on the timeline every 15 turns by default, counting from one shop turn to the next. The interval is configurable with `shopInterval` and must be at least 2, ensuring a move between shops. It offers two random permanent spell upgrades and up to four distinct spells. Upgrade offers are for different spells when possible. Each spell starts with equal weight; buying a spell or one of its upgrades increases its weight by one for future spell and upgrade offers. Existing saved games start with equal weights. Buy at most one upgrade per visit with XP; its price is 10 XP times the level being purchased. Each upgrade adds 1 gold to that spell's base price before applying `spellCostModifier`. Buy spells with gold and hold up to four in your bank, including duplicates. Cast banked spells for free or sell them in the shop for half their current price, rounded down.

The shop covers the board while the spawn timeline and spell bank remain visible. Select a banked spell to inspect or sell it; use the button at the bottom of the shop to resume the game.

Move, Swap and Fusion initially target neighboring cells, including diagonals. Move and Swap each have independent upgrades for range (up to 4 cells in any direction, including diagonals) and enemy targeting. After choosing the first monster, valid targets are highlighted green and cells outside the spell's range are highlighted red.

Fireball and Fireball Barrage deal damage based on each target's maximum HP, rounded up. Both start at 20%. Fireball gains 10 percentage points per damage level, up to 100% at level 9; Fireball Barrage gains 5 points per level, up to 75% at level 12.

Backstab lets one unfrozen friendly monster attack an enemy without moving or provoking a counterattack. It deals 25% of the attacker's attack, rounded up; a damage upgrade increases this in 25% steps to 100%. A separate range upgrade increases its range from 1 to 4 cells, including diagonals.

Heal restores 25% of a friendly monster's maximum HP, rounded up and capped at full health. Its healing upgrade reaches 100% in four levels; a separate target upgrade allows healing up to three wounded friendly monsters per cast. Additional targets must be within range of the first, including diagonally; an independent range upgrade increases that range from 1 to 4 cells.

Freeze lasts one valid turn by default, upgradeable to four. A separate damage upgrade adds 0%, 2.5%, 5%, 7.5%, or 10% of maximum HP per frozen turn, rounded up; this affects both allies and enemies. The damage level is fixed when the spell is cast, and ticks after combat on each frozen turn, including the last.

Shield protects one friendly monster for one valid turn, upgradeable to four. Its separate strength upgrade reduces incoming combat, spell and freeze damage by 25%, 50%, 75% or 100%. Remaining damage is rounded up. The strength is fixed when cast; an existing shield cannot be recast, and merging removes it.

The run ends when no friendly monsters remain or there is no room left for the next spawn.

## Challenges

After a saved non-challenge game ends, choose **Create Challenge**, name it, and use the
slider to select unlimited attempts or a limit of one to five per player.
After a challenge attempt, the game-over screen shows your current placement
and whether you set a new personal best. You can retry from there while the
challenge is open and you have attempts remaining.
The new leaderboard includes your finished game; use **Share challenge** to
show its eight-character code and link.
Alternatively, use **+** on the Challenges page to create a challenge from
a name and text seed, choosing a game mode and attempt limit. This starts with
no completed scores or attempts. The exact, case-sensitive seed text is hashed
with SHA-256; its first 32 bits form the numeric game seed. The same text and
game mode produce the same starting game.
Everyone plays the same game mode and seed; the creator's finished game counts
as their first attempt when a challenge is created from a game. Starting an attempt consumes it, even if abandoned,
while resuming the same saved game does not. The Challenges page shows your
own and participated challenges across all game modes, identifies the mode on
each card, and ranks one best score per player.
While a challenge is open, its leaderboard also shows a running game if its
score exceeds that player's completed best; abandoned games are excluded.
Refresh the leaderboard to see the latest saved scores. Running scores have no
completion time, so tied groups containing one use player IDs as a tiebreaker.
The creator can close a challenge permanently; archiving its game mode also
closes it, even if the mode is later restored. The close confirmation shows how
many games are still running. Only games completed before
closure count. The highest score wins, with ties decided by the earliest
completed best score. Older tied scores without completion times use player IDs.

## Increasing pressure

- Merge friendly monsters to build a stronger team.
- Enemy difficulty increases over time as stronger enemy tiers become more likely to spawn.
- Stronger enemies are more dangerous and yield greater point and XP rewards.
- Defeating enemies and merging friendly monsters adds to your score.
- The goal is to set the highest score and survive the most turns.



## License

See [LICENSE](LICENSE).
