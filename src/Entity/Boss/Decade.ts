/*
    DiepCustom - custom tank game server that shares diep.io's WebSocket protocol
    Copyright (C) 2022 ABCxFF (github.com/ABCxFF)

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program. If not, see <https://www.gnu.org/licenses/>
*/

import GameServer from "../../Game";
import Barrel from "../Tank/Barrel";
import { createDecadeTurret } from "../Tank/AutoTurret";
import TankDefinitions from "../../Const/TankDefinitions";
import AbstractBoss from "./AbstractBoss";

import { Color } from "../../Const/Enums";
import { AIState } from "../AI";

/**
 * Class which represents the boss "Decade" (10th Anniversary pack).
 *
 * Pack definition: 10-sided body (size 67, color 7 = shiny green),
 * 5 minion spawner barrels at 72-degree intervals offset by 18 degrees
 * (pi/10) so they sit on the decagon's edges, not its corners, each spawning
 * 2 minions (10 total) cycling through Twin / Machine Gun / Sniper /
 * Flank Guard / Destroyer / Smasher / Tri-Angle / Overseer variants,
 * plus a central Triple Shot auto turret. HP 10,000 / XP 100,000
 * (2026 Happy Birthdiep spec); body, minions and bullets are shiny
 * green. Each spawned minion randomly becomes a lvl 15-30 tank class
 * (Twin / Machine Gun / Sniper / Flank Guard / Tri-Angle / Destroyer /
 * Overseer / Smasher) with its own AI, 10 alive at most (5 spawners x2,
 * refilled as they die). Boss has no statLevels in code
 * (0 pts) while the pack assumes 7, so bullet fields compensate like
 * FallenOverlord: damage x4, health x6.25, speed x2.05.
 */
export default class Decade extends AbstractBoss {
    public constructor(game: GameServer) {
        super(game);

        this.nameData.values.name = "Decade";
        this.styleData.values.color = Color.Shiny;
        this.physicsData.values.sides = 10;
        this.healthData.values.health = this.healthData.values.maxHealth = 10000;
        this.scoreReward = 100000 * this.game.arena.shapeScoreRewardMultiplier;

        // Body radius 67 in definition units (same as playable
        // Decade's baseSizeOverride), so the shared spawner definition
        // has the same body/barrel ratio on both. AbstractBoss
        // defaults size to 50; leaving it there made the boss's
        // spawners protrude far more than the playable version's.
        this.physicsData.values.size = 67;

        // Spawner size 100x34, distance 10: decagon side length is
        // 2*67*sin(18deg) = 41.41, and WASM trapezoid rendering
        // widens the definition width by ~1/0.7, so width 28.99
        // made the rendered lower (wide) base match one decagon
        // edge; widened to 34 per user request (rendered base
        // ~48.6, a bit wider than one edge). Length/distance push
        // the tip to 110, protruding 46.3 past the apothem (63.72);
        // at size 80/distance 0 the protrusion was only 16.3 after
        // the body-radius fix and the spawners were effectively
        // invisible behind the body border. Minions spawn outside
        // the body. Green minions and the
        // lvl 15/30 variant pool live in TankDefinitions[81], shared
        // with the player-playable Sandbox Decade. Boss-only deltas:
        // autonomous minions (player keeps mouse control) and the
        // 0-stat-point compensation multipliers.
        TankDefinitions[81]!.barrels.forEach((barrelDefinition) => {
            const def = Object.assign({}, barrelDefinition, { delay: 0, canControlDrones: false });
            def.bullet = Object.assign({}, def.bullet, {
                speed: def.bullet.speed * 2.05,
                damage: def.bullet.damage * 4,
                health: def.bullet.health * 6.25
            });
            this.barrels.push(new Barrel(this, def));
        });

        this.scale(Math.pow(1.01, 75 - 1)); // Level 75 size: body 67 -> ~139.9, spawner tip 100 -> ~208.9

        // Central Triple Shot turret, identical definition to the
        // player-playable Decade (socket 25, center 55, sides 44 in
        // definition units): AutoTurret/Barrel multiply by the
        // owner's scaleFactor, so on the boss (scaleFactor ~2.09,
        // body ~139.9) it renders socket ~52.2 / center ~114.9 /
        // sides ~91.9 -- the same size relative to the body as the
        // playable version at any level. Pre-dividing by scaleFactor
        // made it render at the level-1 absolute size (55) and look
        // far too small on the boss body.
        createDecadeTurret(this);
    }

    public tick(tick: number) {
        super.tick(tick);

        if (this.ai.state !== AIState.possessed) {
            this.positionData.angle += this.ai.passiveRotation;
        }
    }
}
