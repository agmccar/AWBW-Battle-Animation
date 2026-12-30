-- capture_battle.lua: mGBA 0.10.x script that records one AW2 battle scene.
--
-- Adapted from ../power_animation/tools/capture_power.lua. It loads a save state, presses A
-- by itself, records the raw video state of every frame, and stops by itself.
--
-- Usage (mGBA: Tools -> Scripting... -> File -> Load script -> this file), then in the
-- scripting window's input line:
--   battle("inf_inf_hq", 2)   load state slot 2, press A, record the scene
--   battle("tank_inf", 2, { att = { type = "tank" }, def = { hp = 40, terrain = 1 } })
--                             the same, but edit the two units first (see "Edits" below)
--   phase2()                  record the infantry set: terrains, armies, COs, HP pairs. Needs slots 2 and 4 as described at phase2.
--   phase3()                  record what phase2 left open: each nation's own infantry, mixed scenery, side rule. Same slots.
--   phase5()                  everything still missing from ANIMATIONS.md, slots 2, 7 (rain), 8 (snow). The list is made by tools/coverage.py --jobs
--   phase4()                  survey of all other units, slot 2
--   phase1(2)                 record the Phase 1 test set
--   stop()                    stop early (also ends a set; run it again to go on where it stopped)
--   status()                  show what's going on
--   CFG.pressAt = 25          (etc.) change options before battle()
--
-- The save state must be at the point where a single A press starts the battle.
-- Don't touch the keyboard while it records. The ROM and the .sav are never written.
--
-- Edits change the game's working RAM right after the state loads, and the state is loaded again
-- when the recording ends, so nothing sticks. Fields, all optional:
--   type  a name from UNITS or a number     hp  1-100 (not 1-10)     ammo  0-15
--   terrain  type number (1 = plain, 8 = HQ; owner + 32*army for properties)
--   army  1 Orange Star, 2 Blue Moon, 3 Green Earth, 4 Yellow Comet, 5 Black Hole: only the player's COLOUR
--   co    CO number, 0-20: the player's CO, and with it which nation's soldiers are DRAWN (see NATIVE). Others crash the game.
--   to    { x, y }: move the unit to this empty tile, e.g. to put the target at a distance. terrain is then set on both tiles.
--   dived true: a submerged sub (bit 0x20 of the unit's state byte, read from a save state with one)
--   from  { x, y }: trade places with the unit there first. The attack still goes to the unit that was targeted, at its new place.
-- For the whole map: clear = true makes everything within 2 tiles plain, map = { { x, y, type }, ... } sets single tiles after that.
-- The units are found by map position: CFG.attAt / CFG.defAt, or at = { att = { x, y }, def = { x, y } } in the edits.
--
-- Output: <project>/captures/<name>/  (this script is expected in <project>/tools/)
--   oam.bin pal.bin io.bin   every frame (io is the full 0x400 bytes, so DMA registers are included)
--   vram.bin bgvram.bin      OBJ / BG video memory, a new block only when it changes
--   iwram.bin                32 KiB every frame (battle variables, per-scanline tables)
--   wram.bin                 256 KiB every CFG.wramEvery frames; wram_frames.tsv lists which
--   shots/NNNNN.png          the frame as mGBA displays it (ground truth)
--   frames.tsv meta.json     index

CFG = CFG or {}
local DEFAULTS = {
	pressAt = 10,       -- frame at which A goes down
	pressFor = 4,       -- frames A is held
	frames = 480,       -- length of the recording (the reference scene needs about 410)
	screenshots = true,
	wramEvery = 30,     -- 0 = never
	attAt = { 4, 9 },   -- map position of the attacker and the defender in the save state
	defAt = { 5, 9 },
}
for k, v in pairs(DEFAULTS) do if CFG[k] == nil then CFG[k] = v end end

local OAM_SIZE, PAL_SIZE, IO_SIZE = 0x400, 0x400, 0x400
local OBJ_VRAM_OFF, OBJ_VRAM_SIZE, BG_VRAM_SIZE = 0x10000, 0x8000, 0x10000
local WRAM_SIZE, IWRAM_SIZE = 0x40000, 0x8000
-- AW2 (USA) working RAM, from comparing inf_inf_hq with inf5_inf_hq (PLAN.md section 8)
local UNIT_TABLE, UNIT_SIZE, ARMY_SIZE, ARMIES, SLOTS = 0x02022690, 12, 0x300, 4, 64
local TERRAIN_MAP, MAP_STRIDE = 0x0201F882, 30
local UNIT_MAPS = { 0x0201E96A, 0x0201E462 } -- per tile: 64 * player + slot + 1. The second is a copy without the moving unit
local PLAYERS, PLAYER_SIZE, P_ARMY, P_CO = 0x020232C8, 0x3C, 0x12, 0x15 -- one record per player
UNITS = { infantry = 1, mech = 2, mdtank = 3, tank = 5, recon = 6, apc = 7, neotank = 8, artillery = 10, rockets = 11,
	antiair = 14, missiles = 15, fighter = 16, bomber = 17, bcopter = 19, tcopter = 20, battleship = 21, cruiser = 22,
	lander = 23, sub = 24 }
local KEY_A = (C and C.GBA_KEY and C.GBA_KEY.A) or 0

local function scriptDir()
	if debug and debug.getinfo then
		local info = debug.getinfo(1, "S")
		if info and info.source then return info.source:match("^@(.*)[/\\][^/\\]*$") end
	end
	return nil
end
local SCRIPT_DIR = scriptDir()
local function outRoot()
	if CFG.outRoot then return CFG.outRoot end
	if SCRIPT_DIR then return SCRIPT_DIR .. "/../captures" end
	return nil
end

local rec = nil
local queue = nil
local function log(msg) console:log("[battle] " .. msg) end
local function warn(msg) console:warn("[battle] " .. msg) end

local function readDomain(domain, offset, size, busBase)
	local mem = emu.memory and emu.memory[domain]
	if mem then
		local ok, data = pcall(mem.readRange, mem, offset, size)
		if ok and data and #data == size then return data end
	end
	return emu:readRange(busBase + offset, size)
end

local function jsonStr(s)
	return '"' .. tostring(s or ""):gsub('\\', '\\\\'):gsub('"', '\\"') .. '"'
end

local function writeMeta(r, finished)
	local f = io.open(r.dir .. "/meta.json", "w")
	if not f then return end
	local title, code = "", ""
	pcall(function() title = emu:getGameTitle() end)
	pcall(function() code = emu:getGameCode() end)
	local rows = {
		'"format": "awbw-battle-capture/1"',
		'"name": ' .. jsonStr(r.name),
		'"slot": ' .. tostring(r.slot),
		'"game_title": ' .. jsonStr(title),
		'"game_code": ' .. jsonStr(code),
		'"frames": ' .. r.count,
		'"edits": ' .. jsonStr(r.editText),
		'"press_at": ' .. r.pressAt,
		'"press_for": ' .. r.pressFor,
		'"vram_blocks": ' .. r.vramBlocks,
		'"bgvram_blocks": ' .. r.bgBlocks,
		'"finished": ' .. tostring(finished),
		'"screenshots": ' .. tostring(r.shots),
		'"fps": 59.7275',
		'"oam_size": ' .. OAM_SIZE,
		'"pal_size": ' .. PAL_SIZE,
		'"io_size": ' .. IO_SIZE,
		'"obj_vram_offset": ' .. OBJ_VRAM_OFF,
		'"obj_vram_size": ' .. OBJ_VRAM_SIZE,
		'"bg_vram_size": ' .. BG_VRAM_SIZE,
		'"iwram_size": ' .. IWRAM_SIZE,
		'"wram_size": ' .. WRAM_SIZE,
	}
	f:write("{\n  " .. table.concat(rows, ",\n  ") .. "\n}\n")
	f:close()
end

local function finish(reason)
	if not rec then return end
	local r = rec
	rec = nil
	pcall(function() emu:clearKey(KEY_A) end)
	if r.light and r.count > 0 then r.files.iwram:seek("cur", -1); r.files.iwram:write("\0") end -- give the file its full length
	for _, f in pairs(r.files) do f:close() end
	writeMeta(r, reason == "done")
	log(string.format("stopped (%s): %d frames, %d OBJ + %d BG VRAM blocks -> %s",
		reason, r.count, r.vramBlocks, r.bgBlocks, r.dir))
	if reason == "done" and r.total >= 300 and not r.damage then warn(r.name .. ": nobody took damage") end
	if not r.sawA then warn("the A press never registered; tell Claude, or press A by hand next time") end
	if r.editText ~= "" then pcall(emu.loadStateSlot, emu, r.slot, 0) end -- drop the edits
end

local function findUnit(at)
	for i = 0, ARMIES * SLOTS - 1 do
		local a = UNIT_TABLE + i * UNIT_SIZE
		if emu:read8(a) ~= 0 and emu:read8(a + 2) == at[1] and emu:read8(a + 3) == at[2] then return a end
	end
	return nil
end

-- The battle's HP counters. They only go down when a hit lands, so no drop means nobody fired.
local function watchDamage(r)
	for i, a in ipairs({ 0x030005DA, 0x030005DE }) do
		local hp = emu:read8(a)
		if r.count > 60 and hp < r.hp[i] then r.damage = true end -- by frame 60 both are set
		r.hp[i] = hp
	end
end

-- Check everything first, then write, so a bad edit changes nothing. Returns a description, or nil and an error.
local function applyEdits(edits)
	local writes, text = {}, {}
	local function put(a, v) writes[#writes + 1] = { a, v } end
	local function tile(x, y, v) put(TERRAIN_MAP + MAP_STRIDE * y + x, v) end
	local places = { att = edits.at and edits.at.att or CFG.attAt, def = edits.at and edits.at.def or CFG.defAt }
	if edits.clear then
		local around = { places.att, places.def }
		for _, side in ipairs({ "att", "def" }) do if edits[side] and edits[side].to then around[#around + 1] = edits[side].to end end
		for _, at in ipairs(around) do
			for y = math.max(0, at[2] - 2), math.min(19, at[2] + 2) do
				for x = math.max(0, at[1] - 2), math.min(MAP_STRIDE - 1, at[1] + 2) do tile(x, y, 1) end
			end
		end
		text[#text + 1] = "clear"
	end
	for _, m in ipairs(edits.map or {}) do
		tile(m[1], m[2], m[3])
		text[#text + 1] = string.format("map (%d,%d)=0x%02x", m[1], m[2], m[3])
	end
	for _, side in ipairs({ "att", "def" }) do
		local e, at = edits[side], places[side]
		if e then
			local a = findUnit(at)
			if not a then return nil, string.format("no unit at (%d,%d) for %s: is this the right save state?", at[1], at[2], side) end
			if e.from then
				local b = findUnit(e.from)
				if not b then return nil, string.format("no unit at (%d,%d) to trade places with", e.from[1], e.from[2]) end
				put(a + 2, e.from[1]); put(a + 3, e.from[2]); put(b + 2, at[1]); put(b + 3, at[2])
				for _, map in ipairs(UNIT_MAPS) do
					local ca, cb = map + MAP_STRIDE * at[2] + at[1], map + MAP_STRIDE * e.from[2] + e.from[1]
					put(ca, emu:read8(cb)); put(cb, emu:read8(ca))
				end
				a = b
			end
			if e.to then -- the game targets a unit, not a tile, and works out the distance from the units' positions (p2_swap_ge, p2_swap_yc)
				local x, y = e.to[1], e.to[2]
				if emu:read8(UNIT_MAPS[1] + MAP_STRIDE * y + x) ~= 0 then return nil, string.format("(%d,%d) is not empty", x, y) end
				put(a + 2, x); put(a + 3, y)
				for _, map in ipairs(UNIT_MAPS) do
					local old = map + MAP_STRIDE * at[2] + at[1]
					put(map + MAP_STRIDE * y + x, emu:read8(old)); put(old, 0)
				end
				if e.terrain then tile(x, y, e.terrain) end
			end
			local kind = type(e.type) == "string" and UNITS[e.type] or e.type
			if e.type and type(kind) ~= "number" then return nil, "unknown unit type " .. tostring(e.type) end
			if e.hp and (e.hp < 1 or e.hp > 100) then return nil, "hp must be 1-100" end
			if e.ammo and (e.ammo < 0 or e.ammo > 15) then return nil, "ammo must be 0-15" end
			if e.army and (e.army < 1 or e.army > 5) then return nil, "army must be 1-5" end
			if e.co and (e.co < 0 or e.co > 20) then return nil, "co must be 0-20" end
			if kind then put(a, kind) end
			if e.dived then put(a + 1, emu:read8(a + 1) | 0x20) end
			-- HP is bits 0-6 and ammo bits 7-10 of the halfword at +4
			local lo, hi = emu:read8(a + 4), emu:read8(a + 5)
			local hp, ammo = e.hp or (lo & 0x7F), e.ammo or ((lo >> 7) | (hi & 7) << 1)
			put(a + 4, hp | (ammo & 1) << 7)
			put(a + 5, (hi & 0xF8) | ammo >> 1)
			if e.terrain then tile(at[1], at[2], e.terrain) end
			local player = PLAYERS + PLAYER_SIZE * ((a - UNIT_TABLE) // ARMY_SIZE)
			if e.army then put(player + P_ARMY, e.army) end
			if e.co then put(player + P_CO, e.co) end
			text[#text + 1] = string.format("%s type=%s hp=%d ammo=%d terrain=%s army=%s co=%s%s", side, tostring(e.type or "same"), hp, ammo,
				tostring(e.terrain or "same"), tostring(e.army or "same"), tostring(e.co or "same"),
				(e.from and string.format(" from=(%d,%d)", e.from[1], e.from[2]) or "") .. (e.dived and " dived" or "") .. (e.to and string.format(" to=(%d,%d)", e.to[1], e.to[2]) or ""))
		end
	end
	for _, w in ipairs(writes) do emu:write8(w[1], w[2]) end
	return table.concat(text, "; ")
end

local function pressing(r)
	return r.count >= r.pressAt and r.count < r.pressAt + r.pressFor
end

-- mGBA's window can overwrite scripted keys once per frame, so the key is also set right
-- before the game reads the keypad.
local function onKeysRead()
	if rec and pressing(rec) then emu:addKey(KEY_A) end
end

local function onFrame()
	local r = rec
	if not r then return end
	local f = r.files

	f.oam:write(readDomain("oam", 0, OAM_SIZE, 0x07000000))
	f.pal:write(readDomain("palette", 0, PAL_SIZE, 0x05000000))
	f.io:write(readDomain("io", 0, IO_SIZE, 0x04000000))
	if r.light then -- the battle's variables only; the rest of the file is a hole that takes no disk space
		f.iwram:write(readDomain("iwram", 0, 0x1000, 0x03000000))
		f.iwram:seek("cur", IWRAM_SIZE - 0x1000)
	else
		f.iwram:write(readDomain("iwram", 0, IWRAM_SIZE, 0x03000000))
	end
	if r.light and r.count == 0 or not r.light and CFG.wramEvery > 0 and r.count % CFG.wramEvery == 0 then
		f.wram:write(readDomain("wram", 0, WRAM_SIZE, 0x02000000))
		f.wramIndex:write(r.count .. "\n")
	end

	local vram = readDomain("vram", OBJ_VRAM_OFF, OBJ_VRAM_SIZE, 0x06000000)
	if vram ~= r.lastVram then
		f.vram:write(vram)
		r.lastVram, r.vramBlocks = vram, r.vramBlocks + 1
	end
	local bg = readDomain("vram", 0, BG_VRAM_SIZE, 0x06000000)
	if bg ~= r.lastBg then
		f.bg:write(bg)
		r.lastBg, r.bgBlocks = bg, r.bgBlocks + 1
	end

	local shot = 0
	if r.shots then
		if pcall(emu.screenshot, emu, string.format("%s/shots/%05d.png", r.dir, r.count)) then shot = 1
		else r.shots = false; warn("screenshot failed; continuing without screenshots") end
	end

	watchDamage(r)
	local keys = 0
	pcall(function() keys = emu:getKeys() end)
	if keys & (1 << KEY_A) ~= 0 then r.sawA = true end
	f.index:write(string.format("%d\t%d\t%d\t%d\t%d\t%d\n",
		r.count, emu:currentFrame(), r.vramBlocks - 1, keys, shot, r.bgBlocks - 1))

	local was = pressing(r)
	r.count = r.count + 1
	if pressing(r) then emu:addKey(KEY_A) elseif was then emu:clearKey(KEY_A) end
	if r.count % 120 == 0 then log(string.format("%d / %d frames", r.count, r.total)) end
	if r.count >= r.total then finish("done") end
end

local function nextInQueue()
	while queue and not rec do
		local job = table.remove(queue.jobs, 1)
		if not job then log(string.format("%s: all done", queue.name)); queue = nil; return end
		log(string.format("%s: %s (%d left after this)", queue.name, job[1], #queue.jobs))
		battle(job[1], job.slot or queue.slot, job[2], job.frames, queue.light) -- refuses captures that already exist, so a second run fills the gaps
	end
end

function battle(name, slot, edits, frames, light)
	if rec then warn("already recording '" .. rec.name .. "'; call stop() first"); return end
	if type(name) ~= "string" or not name:match("^[%w_%-]+$") or type(slot) ~= "number" then
		warn('usage: battle("name", slot), e.g. battle("inf_inf_hq", 2); name: letters, digits, _ or -')
		return
	end
	local root = outRoot()
	if not root then
		warn('cannot tell where this script lives; set CFG.outRoot = "/path/to/battle_animation/captures"')
		return
	end
	local dir = root .. "/" .. name
	local old = io.open(dir .. "/meta.json", "rb")
	if old then
		local text = old:read("a"); old:close()
		if not text:find('"finished": false', 1, true) then warn(name .. " is already recorded; choose another name"); return end
		log(name .. " was cut short; recording it again")
	end
	pcall(os.execute, 'mkdir -p "' .. dir .. '/shots"')
	if edits and emu:getGameCode():find("AW2E", 1, true) == nil then warn("edits need Advance Wars 2 (USA)"); return end
	local probe = io.open(dir .. "/oam.bin", "wb")
	if not probe then warn("cannot write to " .. dir); return end
	probe:close()

	-- flags 0: core state only (never touches the cartridge save)
	local ok, res = pcall(emu.loadStateSlot, emu, slot, 0)
	if not ok or res == false then warn("could not load state slot " .. slot .. ": " .. tostring(res)); return end

	local editText = ""
	if edits then
		local text, err = applyEdits(edits)
		if not text then warn("edit refused: " .. err); return end
		editText = text
		log("edits: " .. text)
	end

	local r = {
		editText = editText, light = light,
		name = name, slot = slot, dir = dir, count = 0, vramBlocks = 0, bgBlocks = 0,
		shots = CFG.screenshots, total = frames or CFG.frames, pressAt = CFG.pressAt, pressFor = CFG.pressFor,
		sawA = false, files = {}, hp = { 0, 0 }, damage = false,
	}
	for key, file in pairs({ oam = "oam.bin", pal = "pal.bin", io = "io.bin", vram = "vram.bin", bg = "bgvram.bin",
			iwram = "iwram.bin", wram = "wram.bin", wramIndex = "wram_frames.tsv", index = "frames.tsv" }) do
		r.files[key] = assert(io.open(dir .. "/" .. file, "wb"))
	end
	r.files.index:write("idx\temu_frame\tvram_block\tkeys\tshot\tbg_block\n")
	r.files.wramIndex:write("idx\n")
	writeMeta(r, false)
	rec = r
	log(string.format("slot %d loaded; recording %d frames -> %s (hands off the keyboard)", slot, r.total, dir))
end

-- Each test changes one thing compared with inf_inf_hq. ammo = 9 / 0 picks the main gun / the machine gun.
function phase1(slot)
	if rec or queue then warn("busy; call stop() first"); return end
	if type(slot) ~= "number" then warn("usage: phase1(2)"); return end
	queue = { name = "phase1", slot = slot, jobs = {
		{ "p1_kill", { def = { hp = 5 } } },
		{ "p1_plain", { att = { terrain = 1 }, def = { terrain = 1 } } },
		{ "p1_tank_inf", { att = { type = "tank", ammo = 9 } } },
		{ "p1_inf_tank", { def = { type = "tank", ammo = 9 } } },
		{ "p1_tank_tank", { att = { type = "tank", ammo = 9 }, def = { type = "tank", ammo = 9 } } },
		{ "p1_tank_tank_noammo", { att = { type = "tank", ammo = 0 }, def = { type = "tank", ammo = 9 } } },
		{ "p1_mech_tank", { att = { type = "mech", ammo = 3 }, def = { type = "tank", ammo = 9 } } },
		{ "p1_bcopter_inf", { att = { type = "bcopter", ammo = 6 } } },
		{ "p1_artillery_inf", { att = { type = "artillery", ammo = 9 } } },
	} }
	nextInQueue()
end

-- Everything infantry needs. Slot 2: Orange Star (4,9) attacks Blue Moon (5,9). Slot 4: Orange Star, having moved from (4,18) to (5,19),
-- attacks Blue Moon at (5,18) from below. Both on "Design Map 1", one A press before the battle.
-- Short recordings (130 frames) reach the point where background, HP strip and soldiers are all in place.
function phase2()
	if rec or queue then warn("busy; call stop() first"); return end
	local jobs, SHORT, FULL = {}, 130, 400
	local function add(name, edits, frames, slot) jobs[#jobs + 1] = { "p2_" .. name, edits, frames = frames, slot = slot } end
	local hex = function(v) return string.format("%02x", v) end

	-- 1. Armies: each AW2 army attacks once and defends once, on plains; then again standing in a river (type 2)
	for _, p in ipairs({ { 3, 4 }, { 4, 5 }, { 5, 3 } }) do
		add(string.format("army_%d_%d", p[1], p[2]), { clear = true, att = { army = p[1] }, def = { army = p[2] } }, FULL)
	end
	for _, p in ipairs({ { 1, 2 }, { 2, 3 }, { 3, 4 }, { 4, 5 }, { 5, 1 } }) do
		add(string.format("river_%d_%d", p[1], p[2]), { clear = true, att = { army = p[1], terrain = 2 }, def = { army = p[2], terrain = 2 } }, FULL)
	end
	-- The same defenders without changing a player's army, in case that edit doesn't take: they trade places with Blue Moon's unit
	add("swap_ge", { clear = true, def = { from = { 6, 9 } } }, FULL)
	add("swap_yc", { clear = true, def = { from = { 7, 9 } } }, FULL)

	-- 2. Same column: which side does each army take? 1 v 3 and mirror matches are deviation D1 in the engine
	local below = { att = { 4, 18 }, def = { 5, 18 } }
	for _, p in ipairs({ { 1, 3 }, { 3, 1 }, { 2, 4 }, { 4, 2 }, { 4, 5 }, { 5, 2 }, { 1, 1 }, { 2, 2 }, { 2, 1 }, { 3, 4 }, { 5, 3 } }) do
		add(string.format("side_%d_%d", p[1], p[2]), { at = below, att = { army = p[1] }, def = { army = p[2] } }, SHORT, 4)
	end

	-- 3. Who shoots, is shot at and falls, by number of soldiers: attacker HP, defender HP, and the terrain types under them
	for _, h in ipairs({ { 10, 10, 1, 1 }, { 30, 40, 1, 1 }, { 70, 70, 1, 1 }, { 10, 50, 1, 1 }, { 30, 70, 1, 1 }, { 40, 50, 1, 1 }, { 80, 50, 1, 1 },
			{ 50, 100, 0x28, 0x48 }, { 10, 70, 1, 1 }, { 60, 90, 1, 1 }, { 70, 100, 1, 1 }, { 100, 90, 1, 1 }, { 20, 30, 1, 1 }, { 60, 30, 1, 1 },
			{ 100, 50, 1, 1 }, { 100, 70, 1, 1 }, { 90, 90, 1, 0x48 } }) do
		add(string.format("hp_%d_%d", h[1], h[2]), { clear = true, att = { hp = h[1], terrain = h[3] }, def = { hp = h[2], terrain = h[4] } }, FULL)
	end

	-- 4. Backgrounds, two per recording, with plains all around. Then the same terrains with a neutral city below.
	local function pairsOf(prefix, list, around)
		for i = 1, #list, 2 do
			local a, b = list[i], list[i + 1] or 1
			add(prefix .. hex(a) .. "_" .. hex(b), { clear = true, att = { terrain = a }, def = { terrain = b },
				map = around and { { 4, 10, around }, { 5, 10, around } } }, SHORT)
		end
	end
	local land = { 0x01, 0x02, 0x03, 0x04, 0x05, 0x0C, 0x0D, 0x11 } -- 7 is sea
	local owned = { 0x06, 0x0A, 0x0B, 0x0E, 0x14 }                  -- neutral city, airport, port, base, lab
	for player = 1, 4 do for _, t in ipairs({ 0x08, 0x06, 0x0A, 0x0B, 0x0E, 0x14 }) do owned[#owned + 1] = player * 32 + t end end
	pairsOf("bg_", land)
	pairsOf("bg_", owned)
	pairsOf("bgcity_", land, 0x06)
	-- Properties of Black Hole: the players become army 5
	for _, t in ipairs({ 0x08, 0x06, 0x0A, 0x0B, 0x0E, 0x14 }) do
		add("bgbh_" .. hex(t), { clear = true, att = { army = 5, terrain = 0x20 + t }, def = { army = 5, terrain = 0x40 + t } }, SHORT)
	end

	-- 5. What a plain shows in the distance: each kind of neighbour below, then a city at each other place around the two units
	local near = { 0x02, 0x03, 0x04, 0x05, 0x07, 0x0C, 0x0D, 0x11, 0x0A, 0x0B, 0x0E, 0x28, 0x14, 0x26 }
	for i = 1, #near, 2 do -- the units stand apart from each other's neighbour: (3,9) is only next to the left one, (6,9) only to the right one
		add("near_" .. hex(near[i]) .. "_" .. hex(near[i + 1]), { clear = true, att = {}, def = {}, map = { { 3, 9, near[i] }, { 6, 9, near[i + 1] } } }, SHORT)
	end
	for _, c in ipairs({ { "up", 4, 8 }, { "down", 4, 10 }, { "left", 3, 9 }, { "upleft", 3, 8 }, { "downleft", 3, 10 }, { "left2", 2, 9 }, { "up2", 4, 7 }, { "down2", 4, 11 } }) do
		add("city_" .. c[1], { clear = true, att = {}, def = {}, map = { { c[2], c[3], 0x06 } } }, SHORT)
	end

	-- 6. CO faces: 1 Andy, 2 Max, 3 Olaf, 4 Sami, 5 Grit, 6 Kanbei, 7 Sonja, 8 Eagle, 9 Drake, 10 Sturm, 11 Flak, 12 Lash, 13 Adder,
	-- 14 Hawke, 15 Hachi, 16 Colin, 17 Jess, 18 Sensei; 19 and 20 are dialogue soldiers. 21 or 22 crashes the game. 0 is Nell.
	for co = 1, 19, 2 do add(string.format("co_%d_%d", co, co + 1), { clear = true, att = { co = co }, def = { co = co + 1 } }, SHORT) end

	queue = { name = "phase2", slot = 2, jobs = jobs }
	local n = 0
	for _, j in ipairs(jobs) do n = n + j.frames end
	log(string.format("phase2: %d recordings, about %d minutes at normal speed", #jobs, math.ceil(n / 60 / 60)))
	nextInQueue()
end

-- A CO of each nation. Phase 2 changed the army without the CO, which gives e.g. Orange Star's soldiers in green.
NATIVE = { 1, 3, 8, 6, 14 } -- Andy, Olaf, Eagle, Kanbei, Hawke

-- What phase2 left open. Same save slots.
function phase3()
	if rec or queue then warn("busy; call stop() first"); return end
	local jobs, SHORT, FULL = {}, 130, 400
	local function add(name, edits, frames, slot) jobs[#jobs + 1] = { "p3_" .. name, edits, frames = frames, slot = slot } end
	local function native(n, e) e = e or {}; e.army, e.co = n, NATIVE[n]; return e end
	local hex = function(v) return string.format("%02x", v) end

	-- 1. Each nation's own infantry, attacking and defending, on plains and in a river
	for _, p in ipairs({ { 3, 4 }, { 4, 5 }, { 5, 3 } }) do
		add(string.format("nat_%d_%d", p[1], p[2]), { clear = true, att = native(p[1]), def = native(p[2]) }, FULL)
	end
	for _, p in ipairs({ { 2, 3 }, { 3, 4 }, { 4, 5 }, { 5, 1 } }) do
		add(string.format("natriver_%d_%d", p[1], p[2]), { clear = true, att = native(p[1], { terrain = 2 }), def = native(p[2], { terrain = 2 }) }, FULL)
	end

	-- 2. Same column, with army and CO changed together. In phase2 changing the army alone never moved the attacker off the left.
	local below = { att = { 4, 18 }, def = { 5, 18 } }
	for _, p in ipairs({ { 1, 2 }, { 1, 3 }, { 3, 1 }, { 1, 4 }, { 4, 1 }, { 2, 1 }, { 2, 3 }, { 3, 2 }, { 2, 4 }, { 4, 2 }, { 5, 1 }, { 2, 5 }, { 5, 2 }, { 1, 1 }, { 2, 2 } }) do
		add(string.format("side_%d_%d", p[1], p[2]), { at = below, att = native(p[1]), def = native(p[2]) }, SHORT, 4)
	end

	-- 3. Does a property's look follow its owner's CO? HQ and city of the unit's own player, for each nation
	for n = 1, 5 do
		for _, t in ipairs({ 0x08, 0x06 }) do
			add(string.format("own_%d_%s", n, hex(t)), { clear = true, att = native(n, { terrain = 0x20 + t }), def = native(n, { terrain = 0x40 + t }) }, SHORT)
		end
	end
	-- Cities again, away from other cities and next to one: phase2 showed two pictures for Blue Moon's
	for _, t in ipairs({ 0x06, 0x26, 0x46, 0x66, 0x86 }) do
		add("alone_" .. hex(t), { clear = true, att = { terrain = t }, def = {} }, SHORT)
		add("aloneR_" .. hex(t), { clear = true, att = {}, def = { terrain = t } }, SHORT)
		add("both_" .. hex(t), { clear = true, att = { terrain = t }, def = { terrain = t } }, SHORT)
	end

	-- 4. Which scenery wins when a unit has two kinds of neighbour? Left unit: a at its left, b above. Right unit: a below, b at its right.
	local function two(name, under, a, b)
		add(name, { clear = true, att = { terrain = under }, def = { terrain = under }, map = { { 3, 9, a }, { 4, 8, b }, { 5, 10, a }, { 6, 9, b } } }, SHORT)
	end
	local views = { 0x06, 0x03, 0x05, 0x07 } -- city, mountain, road, sea
	for _, a in ipairs(views) do
		for _, b in ipairs(views) do if a ~= b then two("mix_" .. hex(a) .. "_" .. hex(b), 0x01, a, b) end end
	end
	-- Does the tile the enemy stands on count?
	add("enemy_01_03", { clear = true, att = { terrain = 0x01 }, def = { terrain = 0x03 } }, SHORT)
	add("enemy_05_01", { clear = true, att = { terrain = 0x05 }, def = { terrain = 0x01 } }, SHORT)

	-- 5. Scenery around a road, then around other terrains: mountain, road, sea and city together, to see whether anything changes
	for _, l in ipairs({ { 0x03, 0x07 }, { 0x05, 0x02 }, { 0x04, 0x0D } }) do
		add("road_" .. hex(l[1]) .. "_" .. hex(l[2]), { clear = true, att = { terrain = 0x05 }, def = { terrain = 0x05 }, map = { { 4, 8, l[1] }, { 5, 8, l[2] } } }, SHORT)
	end
	for _, l in ipairs({ { 0x02, 0x03 }, { 0x04, 0x0C }, { 0x0D, 0x11 }, { 0x0A, 0x0B }, { 0x0E, 0x28 } }) do
		add("around_" .. hex(l[1]) .. "_" .. hex(l[2]), { clear = true, att = { terrain = l[1] }, def = { terrain = l[2] },
			map = { { 3, 9, 0x03 }, { 4, 8, 0x05 }, { 4, 10, 0x07 }, { 6, 9, 0x03 }, { 5, 8, 0x05 }, { 5, 10, 0x07 } } }, SHORT)
	end

	-- 6. Terrain infantry can't stand on, or that has no name yet. One unit each, last, because the game may not like them.
	for _, t in ipairs({ 0x07, 0x09, 0x0F, 0x10, 0x12, 0x13 }) do add("odd_" .. hex(t), { clear = true, att = { terrain = t }, def = {} }, SHORT) end

	queue = { name = "phase3", slot = 2, jobs = jobs }
	local n = 0
	for _, j in ipairs(jobs) do n = n + j.frames end
	log(string.format("phase3: %d recordings, about %d minutes at normal speed", #jobs, math.ceil(n / 60 / 60)))
	nextInQueue()
end

-- Survey of the other units, to find out how they are built before recording everything. Slot 2.
-- Indirect attacks: the target is moved two tiles north, to (5,7). That is 3 tiles from the attacker, in range of all four indirect units.
-- light: RAM is stored only as far as needed, about half the disk space.
function phase4()
	if rec or queue then warn("busy; call stop() first"); return end
	local jobs, SHORT, FULL = {}, 130, 400
	local function add(name, edits, frames) edits.clear = true; jobs[#jobs + 1] = { "p4_" .. name, edits, frames = frames } end
	local function u(n, kind, ammo, e) e = e or {}; e.army, e.co, e.type, e.ammo = n, NATIVE[n], kind, ammo; return e end
	local SEA = { battleship = true, cruiser = true, lander = true, sub = true }

	-- 0. Indirect attacks. The first one can be compared with art_inf, a real one. Then the artillery of the other nations and smaller groups.
	local FAR = { 5, 7 }
	for _, w in ipairs({ { "artillery", "infantry", 0 }, { "artillery", "tank", 9 }, { "rockets", "tank", 9 }, { "rockets", "infantry", 0 }, { "missiles", "bcopter", 6 },
			{ "missiles", "fighter", 9 }, { "battleship", "battleship", 9 }, { "battleship", "tank", 9 } }) do
		add(string.format("far_%s_%s", w[1], w[2]), { att = u(1, w[1], 5, { terrain = SEA[w[1]] and 7 or nil }),
			def = u(2, w[2], w[3], { terrain = SEA[w[2]] and 7 or nil, to = FAR }) }, FULL)
	end
	for _, p in ipairs({ { 2, 3 }, { 3, 4 }, { 4, 5 }, { 5, 1 } }) do
		add(string.format("far_artillery_%d_%d", p[1], p[2]), { att = u(p[1], "artillery", 5), def = u(p[2], "artillery", 5, { to = FAR }) }, FULL)
	end
	for _, hp in ipairs({ 80, 60, 40, 20 }) do
		add("far_artillery_hp_" .. hp, { att = u(1, "artillery", 5, { hp = hp }), def = u(2, "artillery", 5, { hp = hp, to = FAR }) }, FULL)
	end

	-- 1. How do behaviour and art depend on the nation, the number of vehicles, the terrain? One unit in depth: the tank, gun then machine gun
	for _, p in ipairs({ { 1, 2 }, { 3, 4 }, { 4, 5 }, { 5, 3 } }) do
		add(string.format("tank_%d_%d", p[1], p[2]), { att = u(p[1], "tank", 9), def = u(p[2], "tank", 9) }, FULL)
	end
	for _, hp in ipairs({ 80, 60, 40, 20 }) do
		add("tank_hp_" .. hp, { att = u(1, "tank", 9, { hp = hp }), def = u(2, "tank", 9, { hp = hp }) }, FULL)
	end
	add("tankmg_3_4", { att = u(3, "tank", 0), def = u(4, "tank", 0) }, FULL)

	-- 2. Every other weapon once: attacker, its ammo, defender, its ammo. ammo 0 = second weapon
	for _, w in ipairs({ { "mech", 3, "tank", 9 }, { "mech", 0, "infantry", 0 }, { "recon", 0, "recon", 0 }, { "mdtank", 8, "mdtank", 8 }, { "mdtank", 0, "infantry", 0 },
			{ "neotank", 9, "neotank", 9 }, { "neotank", 0, "infantry", 0 }, { "antiair", 9, "infantry", 0 }, { "antiair", 9, "bcopter", 6 }, { "bcopter", 6, "tank", 9 },
			{ "bcopter", 0, "bcopter", 0 }, { "fighter", 9, "bomber", 9 }, { "bomber", 9, "tank", 9 }, { "fighter", 9, "fighter", 9 }, { "tank", 9, "apc", 0 }, { "tank", 9, "artillery", 9 },
			{ "sub", 6, "cruiser", 9 }, { "cruiser", 9, "sub", 6 }, { "cruiser", 0, "bcopter", 6 }, { "sub", 6, "lander", 0 }, { "bomber", 9, "battleship", 9 } }) do
		add(string.format("%s%d_%s%d", w[1], w[2], w[3], w[4]), { att = u(1, w[1], w[2], { terrain = SEA[w[1]] and 7 or nil }),
			def = u(2, w[3], w[4], { terrain = SEA[w[3]] and 7 or nil }) }, FULL)
	end

	-- 3. Every unit of every nation, standing: only its look
	for _, kind in ipairs({ "mech", "recon", "mdtank", "neotank", "apc", "artillery", "rockets", "antiair", "missiles", "fighter", "bomber", "bcopter", "tcopter",
			"battleship", "cruiser", "lander", "sub" }) do
		for _, p in ipairs({ { 1, 2 }, { 3, 4 }, { 5, 1 } }) do
			local t = SEA[kind] and 7 or nil
			add(string.format("look_%s_%d_%d", kind, p[1], p[2]), { att = u(p[1], kind, 3, { terrain = t }), def = u(p[2], kind, 3, { terrain = t }) }, SHORT)
		end
	end

	queue = { name = "phase4", slot = 2, jobs = jobs, light = true }
	local n = 0
	for _, j in ipairs(jobs) do n = n + j.frames end
	log(string.format("phase4: %d recordings, about %d minutes at normal speed", #jobs, math.ceil(n / 60 / 60)))
	nextInQueue()
end

-- Fills the gaps in ANIMATIONS.md. Battles run past the end of the scene until the map is back (frame 411);
-- the ones for a background alone are short. Slot 2, and the same battle in rain (slot 7) and snow (slot 8).
function phase5()
	if rec or queue then warn("busy; call stop() first"); return end
	local list, err = loadfile((SCRIPT_DIR or ".") .. "/capture_jobs.lua")
	if not list then warn("no list: run python3 tools/coverage.py --jobs (" .. tostring(err) .. ")"); return end
	local jobs = list()
	local n = 0
	for _, j in ipairs(jobs) do j.frames = j.frames or 420; n = n + j.frames end
	queue = { name = "phase5", slot = 2, jobs = jobs, light = true }
	log(string.format("phase5: %d recordings, about %d minutes at normal speed", #jobs, math.ceil(n / 60 / 60)))
	nextInQueue()
end

function stop()
	queue = nil
	if rec then finish("stop()") else log("not recording") end
end

function status()
	if rec then log(string.format("recording '%s': %d / %d frames", rec.name, rec.count, rec.total))
	else log("idle. Output root: " .. tostring(outRoot())) end
	log(string.format("CFG: pressAt=%d pressFor=%d frames=%d screenshots=%s wramEvery=%d",
		CFG.pressAt, CFG.pressFor, CFG.frames, tostring(CFG.screenshots), CFG.wramEvery))
end

-- Global ids, so re-loading this script replaces the callbacks instead of stacking them.
if _BATTLE_FRAME_CB then callbacks:remove(_BATTLE_FRAME_CB) end
if _BATTLE_KEYS_CB then callbacks:remove(_BATTLE_KEYS_CB) end
_BATTLE_FRAME_CB = callbacks:add("frame", function() onFrame(); if queue then nextInQueue() end end)
_BATTLE_KEYS_CB = callbacks:add("keysRead", onKeysRead)
log('ready. Example: battle("inf_inf_hq", 2)')
