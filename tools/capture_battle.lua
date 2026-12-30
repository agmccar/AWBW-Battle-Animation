-- capture_battle.lua: mGBA 0.10.x script that records one AW2 battle scene.
--
-- Adapted from ../power_animation/tools/capture_power.lua. It loads a save state, presses A
-- by itself, records the raw video state of every frame, and stops by itself.
--
-- Usage (mGBA: Tools -> Scripting... -> File -> Load script -> this file), then in the
-- scripting window's input line:
--   battle("inf_inf_hq", 2)   load state slot 2, press A, record the scene
--   stop()                    stop early
--   status()                  show what's going on
--   CFG.pressAt = 25          (etc.) change options before battle()
--
-- The save state must be at the point where a single A press starts the battle.
-- Don't touch the keyboard while it records. The ROM and the .sav are never written.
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
}
for k, v in pairs(DEFAULTS) do if CFG[k] == nil then CFG[k] = v end end

local OAM_SIZE, PAL_SIZE, IO_SIZE = 0x400, 0x400, 0x400
local OBJ_VRAM_OFF, OBJ_VRAM_SIZE, BG_VRAM_SIZE = 0x10000, 0x8000, 0x10000
local WRAM_SIZE, IWRAM_SIZE = 0x40000, 0x8000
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

function battle(name, slot)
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
	local probe = io.open(dir .. "/oam.bin", "wb")
	if not probe then warn("cannot write to " .. dir); return end
	probe:close()

	-- flags 0: core state only (never touches the cartridge save)
	local ok, res = pcall(emu.loadStateSlot, emu, slot, 0)
	if not ok or res == false then warn("could not load state slot " .. slot .. ": " .. tostring(res)); return end

	local r = {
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

function stop()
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
_BATTLE_FRAME_CB = callbacks:add("frame", onFrame)
_BATTLE_KEYS_CB = callbacks:add("keysRead", onKeysRead)
log('ready. Example: battle("inf_inf_hq", 2)')
