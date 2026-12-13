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

        // Spawner size (80x36, distance 0; 60x20 rendered invisible -
        // too narrow for its length and tip inside the 67-radius body),
        // green minions and the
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

        this.scale(Math.pow(1.01, 75 - 1) * (67 / 50)); // Level 75 size, pack body size 67

        // Central Triple Shot turret (shared with playable Decade);
        // barrel sizes pre-divided by scaleFactor, as AutoTurret/Barrel
        // multiply sizes by the owner's scaleFactor again.
        createDecadeTurret(this, 12, 1 / this.scaleFactor);
    }

    public tick(tick: number) {
        super.tick(tick);

        if (this.ai.state !== AIState.possessed) {
            this.positionData.angle += this.ai.passiveRotation;
        }
    }
}
