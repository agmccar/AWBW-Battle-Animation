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
--   phase1(2)                 record the whole Phase 1 test set, one battle after another
--   stop()                    stop early (also ends phase1)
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
-- The units are found by map position: CFG.attAt / CFG.defAt.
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
	for _, f in pairs(r.files) do f:close() end
	writeMeta(r, true)
	log(string.format("stopped (%s): %d frames, %d OBJ + %d BG VRAM blocks -> %s",
		reason, r.count, r.vramBlocks, r.bgBlocks, r.dir))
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

-- Check everything first, then write, so a bad edit changes nothing. Returns a description, or nil and an error.
local function applyEdits(edits)
	local writes, text = {}, {}
	for _, side in ipairs({ "att", "def" }) do
		local e = edits[side]
		if e then
			local at = CFG[side .. "At"]
			local a = findUnit(at)
			if not a then return nil, string.format("no unit at (%d,%d) for %s", at[1], at[2], side) end
			local kind = type(e.type) == "string" and UNITS[e.type] or e.type
			if e.type and type(kind) ~= "number" then return nil, "unknown unit type " .. tostring(e.type) end
			if e.hp and (e.hp < 1 or e.hp > 100) then return nil, "hp must be 1-100" end
			if e.ammo and (e.ammo < 0 or e.ammo > 15) then return nil, "ammo must be 0-15" end
			if kind then writes[#writes + 1] = { a, kind } end
			-- HP is bits 0-6 and ammo bits 7-10 of the halfword at +4
			local lo, hi = emu:read8(a + 4), emu:read8(a + 5)
			local hp, ammo = e.hp or (lo & 0x7F), e.ammo or ((lo >> 7) | (hi & 7) << 1)
			writes[#writes + 1] = { a + 4, hp | (ammo & 1) << 7 }
			writes[#writes + 1] = { a + 5, (hi & 0xF8) | ammo >> 1 }
			if e.terrain then writes[#writes + 1] = { TERRAIN_MAP + MAP_STRIDE * at[2] + at[1], e.terrain } end
			text[#text + 1] = string.format("%s type=%s hp=%d ammo=%d terrain=%s", side, tostring(e.type or "same"), hp, ammo,
				tostring(e.terrain or "same"))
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
	f.iwram:write(readDomain("iwram", 0, IWRAM_SIZE, 0x03000000))
	if CFG.wramEvery > 0 and r.count % CFG.wramEvery == 0 then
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
		if not job then log("phase1: all done"); queue = nil; return end
		log(string.format("phase1: %s (%d left after this)", job[1], #queue.jobs))
		battle(job[1], queue.slot, job[2]) -- refuses captures that already exist, so a second run fills the gaps
	end
end

function battle(name, slot, edits)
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
	if old then old:close(); warn(dir .. " already exists; choose another name"); return end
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
		editText = editText,
		name = name, slot = slot, dir = dir, count = 0, vramBlocks = 0, bgBlocks = 0,
		shots = CFG.screenshots, total = CFG.frames, pressAt = CFG.pressAt, pressFor = CFG.pressFor,
		sawA = false, files = {},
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
	queue = { slot = slot, jobs = {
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
