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
import AbstractShape from "./AbstractShape";

import { Color, EntityTags } from "../../Const/Enums";
import { shinyChance } from "../../config";

/**
 * Hexagon entity class.
 * Rare, strong polygon: 1500 HP, awards 1500 score.
 * Shiny hexagons have 10x health and award 100x score.
 */
export default class Hexagon extends AbstractShape {
    protected static BASE_ROTATION = AbstractShape.BASE_ROTATION / 2;
    protected static BASE_ORBIT = AbstractShape.BASE_ORBIT / 2;
    protected static BASE_VELOCITY = AbstractShape.BASE_VELOCITY / 2;

    public constructor(game: GameServer, shiny=Math.random() < shinyChance) {
        super(game);

        this.nameData.values.name = "Hexagon";

        this.healthData.values.health = this.healthData.values.maxHealth = 1500;
        this.physicsData.values.size = 110 * Math.SQRT1_2;
        this.physicsData.values.sides = 6;
        // Reuse the cyan team color; adding a new Color would overflow the client's color table.
        this.styleData.values.color = shiny ? Color.Shiny : Color.TeamBlue;

        this.physicsData.values.absorbtionFactor = 0.25;
        this.physicsData.values.pushFactor = 11;

        this.isShiny = shiny;

        this.damagePerTick = 4;
        this.scoreReward = 1500;

        if (shiny) {
            this.scoreReward *= 100;
            this.healthData.values.health = this.healthData.values.maxHealth *= 10;
            this.entityTags |= EntityTags.isShiny;
        }

        this.arenaMobID = "hexagon";
    }
}
