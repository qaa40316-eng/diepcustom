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

import GameServer from "../Game";
import ArenaEntity, { ArenaState } from "../Native/Arena";

import ShapeManager from "../Misc/ShapeManager";
import SandboxBots, { SandboxPracticeMode } from "../Misc/SandboxBots";
import Client from "../Client";
import TankBody from "../Entity/Tank/TankBody";
import { ArenaFlags } from "../Const/Enums";

/**
 * Manage shape count
 */
export class SandboxShapeManager extends ShapeManager {
    protected get wantedShapes() {
        let i = 0;
        for (const client of this.game.clients) {
            if (client.camera) i += 1;
        }
        // Bots farm shapes too; keep the field stocked for them.
        i += (this.game.arena as SandboxArena).getBotCount?.() ?? 0;
        return Math.floor(i * 12.5);
    }
}

/**
 * Sandbox Gamemode Arena
 */
export default class SandboxArena extends ArenaEntity {
    static override GAMEMODE_ID: string = "sandbox";

    /** Limits shape count to floor(12.5 * player count) */
    protected shapes: ShapeManager = new SandboxShapeManager(this);

    /** AI bot players (max 9), adjustable from the in-game panel. */
    private bots: SandboxBots;

    public setBotCount(count: number): number {
        return this.bots.setCount(count);
    }

    public getBotCount(): number {
        return this.bots ? this.bots.count : 0;
    }

    /** Practice mode (none / 2teams / 4teams / tag); no achievements. */
    public setPracticeMode(mode: SandboxPracticeMode): SandboxPracticeMode {
        this.game.enableAchievements = false;
        return this.bots.setPracticeMode(mode);
    }

    public getPracticeMode(): SandboxPracticeMode {
        return this.bots ? this.bots.getPracticeMode() : "none";
    }

    public override spawnPlayer(tank: TankBody, client: Client) {
        // Team first so factory spawn / colours see the practice team.
        this.bots.onPlayerSpawn(tank, client);
        super.spawnPlayer(tank, client);
    }

    /** Bots count as alive players for the leaderboard / leader arrow. */
    public override getAlivePlayers(): TankBody[] {
        return [...super.getAlivePlayers(), ...this.bots.aliveTanks()];
    }

    public constructor(game: GameServer) {
        super(game);

        this.arenaData.values.flags |= ArenaFlags.canUseCheats;
        this.state = ArenaState.OPEN; // Sandbox should start instantly, no countdown
        this.game.enableAchievements = false;
        this.bots = new SandboxBots(game, this);

        this.setSandboxArenaSize(0);
    }
    
    public setSandboxArenaSize(playerCount: number) {
        const arenaSize = Math.floor(25 * Math.sqrt(Math.max(playerCount, 1))) * 100;
        this.updateBounds(arenaSize, arenaSize);
    }

    public tick(tick: number) {
        // Arena grows with bots too, so 9 max-level bots are not crammed
        // into the single-player sandbox.
        this.setSandboxArenaSize(this.game.clients.size + this.getBotCount());
        this.bots.tick(tick);

        super.tick(tick);
    }
}
