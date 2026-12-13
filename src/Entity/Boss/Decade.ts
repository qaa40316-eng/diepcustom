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
import AutoTurret from "../Tank/AutoTurret";
import { BarrelDefinition } from "../../Const/TankDefinitions";
import TankDefinitions from "../../Const/TankDefinitions";
import AbstractBoss from "./AbstractBoss";

import { Color } from "../../Const/Enums";
import { AIState } from "../AI";

/**
 * Class which represents the boss "Decade" (10th Anniversary pack).
 *
 * Pack definition: 10-sided body (size 67, color 7 = shiny green),
 * 5 minion spawner barrels at 72-degree intervals, each spawning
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

        TankDefinitions[81]!.barrels.forEach((barrelDefinition) => {
            // Autonomous minions: not steered by the boss AI's inputs.
            // Spawner appearance: pack def (53.65x32.19, distance 51.56)
            // renders fully outside the body (150x90 trapezoid at ~219
            // from center) after the x2.8 boss scale - far bigger than
            // other summoner bosses (Guardian 100x71.4 / Summoner
            // 135x71.4, mostly behind the body, ~5-29 protruding).
            // 60x20 at distance 0 renders 168x56 with only ~28
            // protruding past the 140-radius body, like Summoner.
            const def = Object.assign({}, barrelDefinition, { delay: 0, canControlDrones: false, size: 60, width: 20, distance: 0 });
            def.bullet = Object.assign({}, def.bullet, {
                speed: def.bullet.speed * 2.05,
                damage: def.bullet.damage * 4,
                health: def.bullet.health * 6.25,
                color: Color.Shiny,
                // Twin, Machine Gun, Sniper, Flank Guard, Tri-Angle, Destroyer, Overseer, Smasher
                minionVariants: [1, 7, 6, 8, 9, 10, 11, 36]
            });
            this.barrels.push(new Barrel(this, def));
        });

        this.scale(Math.pow(1.01, 75 - 1) * (67 / 50)); // Level 75 size, pack body size 67

        // Central Triple Shot turret, barrels closer than Triple Shot's
        // +/-45deg: +/-22.5deg, tips ~21.5 apart vs 29.4 width = slight overlap.
        // Barrel defs are pre-divided by scaleFactor: AutoTurret/Barrel
        // multiply sizes by the owner's scaleFactor again.
        const sf = this.scaleFactor;
        const turretBarrel = (angle: number): BarrelDefinition => ({
            angle, offset: 0, size: 55 / sf, width: (42 * 0.7) / sf, delay: 0,
            reload: 1, recoil: 0.3, isTrapezoid: false, trapezoidDirection: 0, addon: null,
            bullet: { type: "bullet", health: 1, damage: 0.65, speed: 1.2, scatterRate: 1, lifeLength: 1, sizeRatio: 1, absorbtionFactor: 1, color: Color.Shiny }
        });
        const turret = new AutoTurret(this, turretBarrel(0), 12);
        new Barrel(turret, turretBarrel(-Math.PI / 8));
        new Barrel(turret, turretBarrel(Math.PI / 8));
    }

    public tick(tick: number) {
        super.tick(tick);

        if (this.ai.state !== AIState.possessed) {
            this.positionData.angle += this.ai.passiveRotation;
        }
    }
}
