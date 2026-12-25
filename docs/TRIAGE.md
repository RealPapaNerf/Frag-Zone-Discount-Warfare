# Frag Zone: Discount Combat — Triage List

Mark each line: `[k]` keep · `[b]` bench · `[x]` cut

**An unmarked box means keep.** Ticking stopped partway through the first pass;
rather than leave that ambiguous, every empty box was resolved to `[k]` on
17 Oct 2026. Only `[b]` and `[x]` are decisions against something, so from here
on an empty box means "not written down yet", not "undecided".

Everything discussed so far, with refinements folded in. Grouped by category.

## WEAPONS — AS SEEN ON TV (real QVC/infomercial products, made lethal)

- [k] **Slap Chop** — melee, dices on contact. Combo counter in infomercial font.
- [b] **ShamWow** — throwable, absorbs an enemy entirely. Wring it out to respawn them as your hostage.
- [k] **Snuggie** — wearable camo. Invisible, but can't aim (arms in sleeves) shoot from the hip.
- [k] **George Foreman Grill** — deployable trap. Flattens whoever steps on it.
- [k] **The Clapper** — clap twice: all map lights off. Clap twice more: every *other* player illuminates. Lights return after ~10s. Not lethal by itself — you need a second weapon in hand before you clap, or you're hunting around for a weapon in the dark. Clap → slay.
- [x] **Flex Seal** — spray a doorway, it's a wall. Spray a teammate, they're waterproof.
- [k] **Chia Pet grenade** — throw it, it grows. Hit someone: they *become* the hedge. A goat spawns and eats the hedge. They respawn as the goat.
- [k] **Magic Bullet** — blender-rifle. Fires a literal magic bullet that curves toward whoever's winning.
- [k] **OxiClean** — removes enemies' *kills* from the scoreboard. Non-lethal, infuriating.
- [k] **Thighmaster** — crush enemies on grab. +movement speed for 5s after (leg day).
- [k] **Shake Weight** — charge by shaking; longer shake = bigger shockwave. Everyone can see you doing it.
- [x] **NordicTrack** — vehicle. Goes nowhere. Pistons hit for 100.
- [k] **Ginsu knife** — throwable, infinite. Cuts a can, a tomato, your brother.
- [k] **Ronco Rotisserie** — "set it and forget it" turret. Spins. Shoots chickens.
- [k] **Pocket Fisherman** — grapple. Reels enemies to you.
- [k] **Bedazzler** — lethal. On respawn the victim is bedazzled. Each additional Bedazzler death adds more rhinestones; they get heavier and heavier (slower, louder, sparkle through walls).
- [k] **Ped Egg** — 1 HP per tick, held on someone like a cheese grater. Horrible.

---

## WEAPONS — WALLY WORLD DISCOUNT WARFARE

- [k] **Stapler ladder** — stapler → staple gun → stapler gun → stapler gun gun (fires a stapler gun that explodes into staplers and staples
- [k] **Swingline vs knockoff** — red Swingline: very powerful, limited staples. (legendary drop). Knockoff takes more staples to kill
- [k] **DVD launcher** — assembled from parts. Frisbee ricochet; each disc is a knockoff title ("Shark Tail 2," "Air Buddies 9"). Direct-to-video = double damage.
- [k] **Rubber band gatling**
- [k] **Three-hole punch** — shotgun shaped like a 3 hole punch. shoots very powerful 3-pellet spread. Punches see-through holes in walls.
- [k] **Label maker** — kill an enemy by hitting them with it, you tag an enemy with a word; it becomes their kill-feed name for the match.
- [k] **Paper shredder** — carry it around aiming paper shredder part out. Eats incoming projectiles from behind; eats *enemies* from the front. Graphic pulled-in-and-sprayed animation.
- [k] **Laminator** — melee first. Add a part → Laminator Launcher. On hit (melee or launched), the laminator slowly rolls the victim in feet first. Funny, graphic flattening animation plays. Flat players slide under doors.
- [k] **Lava lamp** — plug it in, it is a molotov with a 30s warm-up. come back when it's done and throw it. steal someone else's work. 'Chintziest and strongest thing in the bin.
- [k] **Fax machine** — teleporter. Shoot it at a spot: you move there. Shoot it at an enemy: you co-locate on them, they become a cover sheet, they die.
- [k] **Office chair** — mount, spin, rolling melee. Only works downhill.
- [k] **Keurig** — heals you (20s brew timer, everyone hears it) AND shoots scalding cups at enemies.
- [k] **Compass** — melee. Also draws nice circles.

---

## WEAPONS — CONSTRUCTION ZONE (cranked to 11)

- [k] **Nail gun** — pins enemies to walls for 3s. Framing nailer = 3-round burst; roofing nailer = SMG.
- [k] **Reciprocating saw** — sustained melee. Hold and your arm blurs.
- [k] **Circular saw** — throwable, rolls along floors and up walls.
- [k] **Chainsaw** — pull-cord start, 3 pulls, each can fail ("come ON").
- [k] **Blowtorch** — short range; victims are on fire *and running*, spreading it.
- [k] **Pressure washer** — long range: obscures (mist). Mid range: pushes. Close range: slices.
- [k] **Paint sprayer** — same range profile as the pressure washer. Victim respawns the color you painted them for the rest of the game.
- [k] **Jackhammer** — everyone else on the map jitters and has trouble aiming; closer = impossible to aim. when you are using it your screen jitters so much you can't see. it takes a moment to wear off. 'Within a kill radius of someone using the jackhammer, you die. Limited run time. Run it too long near where you first started: you fall through the map and die, and so does everyone in the radius. the radius changes randomly. the run time changes randomly.
  - **Bounds** (set 17 Oct 2026). The chaos stays; it is the *ranges* that are
    pinned, so the tool is unpredictable rather than arbitrary. Both random
    numbers are rolled **once per activation**, not per tick — a burst you are
    inside stays stable, and only the next one is a new unknown.

    | Value | Range | Rolled |
    |---|---|---|
    | `killRadius` | 3.0 – 7.0 m | per activation |
    | `runTimeSec` | 2.5 – 6.0 s | per activation |
    | `drillThroughSec` | **3.0 s — fixed** | never |
    | `anchorRadius` | 2.5 m from where the trigger went down | never |
    | `jitterRange` | 18 m, scaling to unaimable at 0 | never |
    | `recoverySec` | 1.2 s for the shake to bleed off | never |

  - **Why the drill-through timer is the fixed one.** Three random numbers is
    noise; two randoms against one constant is a gamble, and a gamble is what
    makes the wielder feel unsafe. 3.0 s is the one fact you can learn and
    plan around — and it sits *inside* the 2.5-6.0 s run-time range on
    purpose. Sometimes the tool quits before the floor does and you get away
    with standing still; sometimes it doesn't. You never know which run you
    are on until it happens.
  - **The wielder is the one in danger.** You cannot see, you do not know your
    own kill radius, you do not know how long the tool has left, and staying
    put for 3 s drops you through the map along with anyone near you. So you
    have to keep moving while blind, in an arena with ledges and a kill plane.
    That is where the unsafety comes from — your own tool, not the enemy.
- [b] **Concrete mixer** — fires wet cement. Slow → freeze into a statue. Statues are cover.
- [b] **Backhoe** — drivable. Bucket is a grab. Scoop and fling a brother.
- [k] **Shop vac** — sucks in bullets and grenades. Spits them out the back 3–5s later (tune). Right-click to aim them, or they just fire out behind you. Also sucks up raccoons.
- [k] **Wet floor sign** — deployable. Run over influence radius: fall, drop weapon. You were warned.
- [k] **Spud gun (PVC potato cannon)** — the sniper. Hairspray propellant, ignites unreliably.
- [b] **Tape measure** — whip. Snaps back, 1 self-damage every time.
- [k] **Mulcher → Mulcher Cannon** — recursion rule. Graphic pulled-into-the-mulcher-and-sprayed-on-the-wall animation.
- [k] **Propane tank** — flamethrower, OR fill balloons with propane and leave them as claymores: walk by, pop, catch fire. (Also in Duct Tape mode.)
- [k] **Level** — default trigger: instant animation of you crouching, checking if the floor is level. It isn't. It bothers the level. Throw it via grenade slot (the level screen tells you; you don't read it the first time because you're panicking on the floor). Huge hit radius — the floor isn't accurate, the level is. On hit, it becomes *their* default weapon and they drop their primary.

---

## WEAPONS — GUN GAME (tools ladder)

- [k] hammer → nail gun → leaf blower (pushes off edges) → riding mower (you drive it) → weed whacker (final tier, embarrassingly strong)

---

## WEAPON SHELVES BY MODE (decided 26 Oct 2026)

- **Normal play** — deathmatch, team deathmatch, capture the flag: normal-looking weapons only (the `arena` shelf).
- **As Seen On TV** — the TV shelf only: Slap Chop yes, rifles and rocket launchers no.
- **Mom Comes Home** — normal weapons, plus its own chore weapons.
- **Construction Zone** — the tools.
- **Bargain Bin at Wally World** — its own shelf: the office gear plus the clearance-bin versions of the arena guns (doorbell, telescope, hairdryer, plunger, firework).
- **Duct Tape** — a layer on top of any of the above, keeping that mode's shelf.

Built so far: deathmatch, As Seen On TV, Construction Zone, Bargain Bin at Wally World, Mom Comes Home (first version, 25 Dec 2026).

---

## GAME MODES — KNOCKOFF TITLES
game mode ideas to label some of these game modes.
- [k] Mega Blast War Simulator 2007: Released in 2026: this game's title screen and also the name of team deathmatch
- [k] Super Gun Fight Fight 64 : the game's name for deathmatch

---

## GAME MODES — MOM COMES HOME: deathmatch or team deathmatch in a house map. once a game at a random point in the game

Weapons: normal (the `arena` shelf), plus the chore weapons below.

**Built 25 Dec 2026** on The Old Yard: the Mom Meter (the Suburban is real sound, built in
`src/client/suburban.js`), hiding weapons and taking other people's, chores with one fewer than
there are players, Mom walking about and catching people, being grounded to the
log pile, chore points, and the scramble when she leaves. Chores: mow, dig, weed,
toy bricks, dishes, homework, laundry.

**Still to build:** other sounds, "Who left this out?", chore tools as weapons
(mower, shovel, rake, weed whacker), and spectating as a poltergeist.

- [k] **Mom Meter** — 15s warning, escalating audio (the old Suburban and its muffler, the car door, keys, "boys?").
- [k] **Stash your weapon** in limited shared hiding spots (couch cushions, toy box, under bed, fridge). First one there gets it. You can hide your gun in someone *else's* spot to get them grounded.
- [k] **Wholesome Activity** check — be doing homework/dishes/mowing/reading a book upside down when she rounds the corner, or you're caught.
- [k] **Caught → Chores** — 30–60s chore you must complete before rejoining: move the log pile across the map, wash dishes, dig a hole, load a wheelbarrow with rocks and walk it across the map. You can spectate as a poltergeist, but the chore remains and but *cannot* rejoin until done.
- [k] **"Who left this out?"** — QTE, point at your brother. If he pointed first, you're 'grounded.
- [k] The lawn mower, shovel, rake, weed whacker are weapons. they are also wholesome activities you can be doing. scramble for one of these randomly generated chore weapons and you have a weapon when she leaves.
- [k] **Chores score while she's home** — mowing the whole lawn/dishes while she watches beats a kill. some wholesome activities are worth more than others. there aren't enough wholesome activities for everyone. at least one person is going to get grounded
- [k] **She leaves** ("going to the store, be good") — 5s scramble for weapons wherever they were hidden. Someone hid a rocket launcher in the oven.

---

## GAME MODES — PATCH NOTES MODE: keep all of these. tier 4 and 5 let's build slowly. not vital to the initial gameplay. this is the game mode I would build first. it will be

Notes **stack** and arrive **randomly** every ~2 minutes. Enough notes that no two matches are the same. Build 2–3 game-changers first, add more over time.

**Tier 1 — Nerfs**
- [k] Removed jumping · [k] Removed crouching · [k] Removed reloading · [k] Removed weapon swap · [k] Removed sprint
- [k] "Fixed an issue where players could see" (fog)
- [k] Gravity 1.5x

**Tier 2 — Only-X**
- [k] Only grenades · [k] Only melee · [k] Only headshots count · [k] Only last place can deal damage

**Tier 3 — Weird buffs**
- [k] Rockets are full auto · [k] Rockets are melee only [k] Rockets are grenades only: throw ammunition, it launches when it hits and shoots in a random direction and explodes.
- [k] Axes now SLAY (one-hit) · [k] Axes now launch · [k] Axes launch automatically every 3s whether you want them to or not. [k] Axes are now boomarangs and travel in circles until they hit somebody.
- [k] Explosions heal · [k] boomarangs are boomarangs

**Tier 4 — The devs have changed the game**
- [k] Boulder chase (Crash Bandicoot / Indiana Jones / Andyana Bones)
- [k] Mario Kart battle, current weapons as items
- [k] Rhythm game
- [k] Golf course, gun is a putter
- [k] Andyana Bones and the Temple of Mom

**Tier 5 — The devs are against violent video games**
- [k] Game becomes gardening / cooking / pottery / tea ceremony. Every "non-violent" action produces a 30-foot arterial spray and a shamisen sting. Kill Bill / classic samurai blood. Pruning shears. A whisk. A kiln. The pottery wheel is the most dangerous object in the game. Tarantino-yellow title cards: "Chapter 3: The Garden."

**Flavor**
- [k] Fake "Known Issues" that's just true, shows up on the kill feed on the side: "Known issue: Dallin keeps camping." "known issue: George is spawn camping" or known issues that make fun of players. "Known issue: Phillip likes beans" "known issue: Dallin can't aim" if someone is winning by a lot and flavor is turned on: "known issue: George is OP. George will be Nerfed." the next time george respawns he has a pool noodle. I will think up more of these. maybe this is something we bench, maybe it is  a feature you can turn on in the menu.

---

## GAME MODES — CHEAT MODE

- [k] **Cheat Menu** — noclip 3s, aimbot 3s, wallhack 5s, infinite ammo 10s, teleport, god mode 2s. Each has a *tell* visible to others (screen glitch, sound, flicker). Stronger cheat = bigger tell.
- [k] **REPORT button** — look at a player, hit it. If they cheated in the last 5s: banned to the Ban Lobby (sad room, chat says "appeal denied") 15s, score docked, reporter gets a bounty.
- [k] **False reports cost you** — 3 false = you're banned for "report abuse."
- [k] **Risk curve** — uncaught cheating shortens your cooldowns; getting caught resets them.
- [k] **Vance** — Anti-Cheat NPC in a suit who patrols. Bribe him with points.
- [k] **End-of-match reveal** — everyone's actual cheat count. Most undetected cheats gets a trophy that says "Legit."
- [k] **Honor System variant** — no tells at all. Accuse on vibes. The one the family argues about in real life.
