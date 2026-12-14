#!/usr/bin/env python3
"""Convert official .diep-pack tanks into diepcustom TankDefinitions.json.

Mapping (verified against existing definitions, e.g. Twin/Machine Gun/Destroyer/
Overlord/Stalker/Battleship/Rocketeer):
  size    = distance (default 95)
  width   = 42 * heightMultiplier (default 1); if muzzleScale < 1 also * muzzleScale
  trapezoid if muzzleScale present and != 1; direction pi if muzzleScale < 1 else 0
  bullet damage/health/speed = damage/penetration/speed multipliers
  scatterRate = spreadMultiplier, absorbtionFactor = knockbackMultiplier
  lifeLength = lifetime / 3 (trap 24 -> 8, skimmer 3.9 -> 1.3); drones -1
Decorative (bulletType none) and turret-mounted barrels are represented by the
existing pre/post addons (launcher/pronounced/trapLauncher/auto turrets), so
they are not emitted as firing barrels. Custom tanks 56-61 are untouched.
"""
import copy, json, math, pathlib, re

ROOT = pathlib.Path(__file__).resolve().parent.parent
DEFS = ROOT / "src/Const/TankDefinitions.json"
CUSTOM = ROOT.parent.parent / "user/files/Custom_Pack.diep-pack"
ANNIV = ROOT.parent.parent / "user/files/10th_Anniversary.diep-pack"
STAT_NAMES = ["Movement Speed", "Reload", "Bullet Damage", "Bullet Penetration",
              "Bullet Speed", "Body Damage", "Max Health", "Health Regen"]
KEEP = set(range(56, 62))  # Shotgun..Auto Tank: user-tuned, never overwrite

def r(x):
    return round(float(x), 6) if isinstance(x, (int, float)) else x

def bullet_type(tank, barrel):
    bt = barrel.get("bulletType", "bullet")
    if bt != "drone":
        if tank["name"] in ("Skimmer", "Cyclone"):
            return "skimmer"
        if tank["name"] == "Rocketeer":
            return "rocket"
        return bt
    if tank.get("raises") or tank["name"] in ("Necromancer", "Resurrector"):
        return "necrodrone"
    if tank["name"] in ("Factory", "Automator", "Decade"):
        return "minion"
    if tank["name"] == "Battleship":
        return "swarm"
    return "drone"

def convert_barrel(tank, b):
    muzzle = b.get("muzzleScale", 1)
    height = b.get("heightMultiplier", 1)
    width = 42 * height * (muzzle if muzzle < 1 else 1)
    bt = bullet_type(tank, b)
    flags = b.get("flags") or {}
    out = {
        "angle": r(b.get("angle", 0)),
        "offset": r(b.get("offset", 0)),
        "size": r(b.get("distance", 95)),
        "width": r(width),
        "delay": r(b.get("delay", 0)),
        "reload": r(b.get("reloadMultiplier", 1)),
        "recoil": r(b.get("recoilMultiplier", 1)),
        "isTrapezoid": muzzle != 1,
        "trapezoidDirection": math.pi if muzzle < 1 else 0,
        "addon": "trapLauncher" if bt == "trap" else None,
        "bullet": {
            "type": bt,
            # trap sizeRatio 0.8 in existing defs vs pack bulletSizeMultiplier 1.1
            "sizeRatio": r(0.8 / 1.1 * b["bulletSizeMultiplier"]) if bt == "trap" and "bulletSizeMultiplier" in b
                         else r(b.get("bulletSizeMultiplier", 1)),
            "health": r(b.get("penetrationMultiplier", 1)),
            "damage": r(b.get("damageMultiplier", 1)),
            "speed": r(b.get("speedMultiplier", 1)),
            "scatterRate": r(b.get("spreadMultiplier", 1)),
            "lifeLength": -1 if bt in ("drone", "necrodrone", "minion")
                          else r(b["lifetime"] / 3) if "lifetime" in b else 1,
            "absorbtionFactor": r(b.get("knockbackMultiplier", 1)),
        },
    }
    if "startDistance" in b:
        out["distance"] = r(b["startDistance"])
    if bt in ("drone", "necrodrone", "minion", "swarm"):
        # necrodrone: droneCount is the auto-produced (preSpawn) floor
        # maintained by ShootCycle (Necromancer 0 = claim-only,
        # Resurrector 2/barrel); claiming can raise it to the cap.
        out["droneCount"] = int(b.get("preSpawn", 0)) if bt == "necrodrone" else (
            4294967295 if bt == "swarm" else int(b.get("numDrones", 1)))
        proj = tank.get("projectiles") or []
        idx = b.get("projectile")
        controllable = b.get("droneControllable", True)
        if isinstance(idx, int) and 0 <= idx < len(proj):
            controllable = (proj[idx].get("drone") or {}).get("controllable", controllable)
        out["canControlDrones"] = bool(controllable)
    if flags.get("forceFire"):
        out["forceFire"] = True
    if flags.get("firesOnSecondary"):
        out["fireButton"] = "right"
    if "numBullets" in b:
        out["bullet"]["count"] = int(b["numBullets"])
    return out

def convert_barrels(tank):
    return [convert_barrel(tank, b) for b in tank.get("barrels", [])
            if b.get("bulletType") != "none" and "mountTurret" not in b]

def apply_common(dst, src):
    dst["name"] = src["name"]
    dst["levelRequirement"] = 0 if src["name"] == "Tank" else int(src.get("minLevel", 45))
    dst["fieldFactor"] = r(src.get("zoomMultiplier", 1))
    dst["speed"] = r(src.get("speedMultiplier", 1))
    sides = (src.get("body") or {}).get("sides", 0)
    dst["sides"] = sides if sides else 1
    if (src.get("body") or {}).get("size"):
        dst["baseSizeOverride"] = r(src["body"]["size"])
    inv = src.get("invisibility") or {}
    dst["flags"]["invisibility"] = bool(inv.get("enabled"))
    if src.get("raises"):
        dst["flags"]["canClaimSquares"] = True
    if src.get("scopeDistance"):
        dst["flags"]["zoomAbility"] = True
    dst["stats"] = [{"name": n, "max": int(m)}
                    for n, m in zip(STAT_NAMES, src.get("statsMaxLevel", [7] * 8))]
    dst["barrels"] = convert_barrels(src)
    return dst

def main():
    defs = json.loads(DEFS.read_text())
    custom = json.loads(CUSTOM.read_text())
    anniv = json.loads(ANNIV.read_text())
    by_name = {t["name"]: t for t in defs if t}
    overwritten, skipped = [], []
    for src in custom["tanks"]:
        dst = by_name.get(src["name"])
        if dst is None or dst["id"] in KEEP:
            skipped.append(src["name"]); continue
        apply_common(dst, src)  # keeps id/upgrades/addons/flags template
        overwritten.append(src["name"])

    # Anniversary: append after existing ids, idempotent by name.
    anniv_names = {t["name"] for t in anniv["tanks"]}
    defs = [t for t in defs if not (t and t["id"] >= 62 and t["name"] in anniv_names)]
    for t in defs:
        if t:
            t["upgrades"] = [u for u in t["upgrades"] if u < 62]
    addon_by_name = {"Auto 6": "auto5", "Auto 7": "auto7", "Defender's Son": "autoturret",
                     "Decade": "autoturret", "Blender": "spike", "Mega Smasher": "smasher",
                     "Hitman": "pronounced"}
    added = []
    for src in anniv["tanks"]:
        parents = [{8: 9, 9: 8}.get(x, x) for x in (src.get("upgradesFrom") or [0])]  # pack editor ids swap Flank/Tri-Angle vs existing
        template = copy.deepcopy(defs[parents[0]] if defs[parents[0]] else defs[0])
        template["id"] = len(defs)
        template["upgrades"] = []
        template["preAddon"] = "launcher" if src["name"] == "Cyclone" else None
        template["postAddon"] = addon_by_name.get(src["name"])
        apply_common(template, src)
        if src["name"] == "Decade":
            template["levelRequirement"] = 1
        defs.append(template)
        added.append((template["id"], src["name"], template["levelRequirement"]))
        for p in (parents if src.get("upgradesFrom") else []):  # Decade is a boss, not an upgrade
            if defs[p] and template["id"] not in defs[p]["upgrades"]:
                defs[p]["upgrades"].append(template["id"])

    DEFS.write_text(json.dumps(defs, indent=4, ensure_ascii=False) + "\n")

    cfg = ROOT / "src/config.ts"
    text = cfg.read_text()
    text = re.sub(r"maxPlayerLevel = \d+", "maxPlayerLevel = 60", text)
    text = text.replace("Maximum level that player tanks can have. Default: 45",
                        "Maximum level that player tanks can have. Default: 60")
    cfg.write_text(text)

    # Hexagon shape from pack: size 100, hp/xp 1500, damage 4, knockback 10.
    hex_path = ROOT / "src/Entity/Shape/Hexagon.ts"
    h = hex_path.read_text()
    h = h.replace("110 * Math.SQRT1_2", "100 * Math.SQRT1_2")
    h = h.replace("pushFactor = 11", "pushFactor = 10")
    hex_path.write_text(h)

    print(f"overwritten {len(overwritten)}: {overwritten}")
    print(f"skipped {len(skipped)}: {skipped}")
    print(f"added {len(added)}: {added}")
    print(f"total definitions {len(defs)}, non-null {sum(1 for t in defs if t)}")

if __name__ == "__main__":
    main()
