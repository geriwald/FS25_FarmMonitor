-- FarmMonitor.lua
-- Collects data from silos, productions and animal husbandries,
-- then writes each category to its own JSON file in the modSettings directory.

local modName = g_currentModName  -- capture before it gets reset

FarmMonitor = {}
FarmMonitor.updateInterval    = 10000  -- milliseconds between exports
FarmMonitor.timer             = 0
FarmMonitor.fieldInterval     = 60000  -- milliseconds between field exports
FarmMonitor.cropLiveInterval  = 10000  -- milliseconds between live crop state scans (map)
FarmMonitor.soilDumpInterval  = 10000  -- milliseconds between soil map dump cycles (map)
FarmMonitor.fieldTimer        = 60000  -- start at max so first export fires immediately
FarmMonitor.vehicleInterval     = 2000   -- milliseconds between vehicle exports
FarmMonitor.vehicleTimer        = 0
FarmMonitor.vehicleMetaInterval = 10000  -- milliseconds between vehicle meta exports
FarmMonitor.vehicleMetaTimer    = 10000  -- start at max so first export fires immediately
FarmMonitor.commandInterval   = 1000   -- milliseconds between command checks
FarmMonitor.commandTimer      = 0
FarmMonitor.weatherInterval   = 30000  -- milliseconds between weather exports
FarmMonitor.weatherTimer      = 30000  -- start at max so first export fires immediately
FarmMonitor.soilState         = nil    -- incremental soil export state machine
FarmMonitor.soilScanMode      = "owned" -- "owned" = nur eigene Felder, "all" = alle Felder
FarmMonitor.soilActiveLayers  = {}     -- Set {name → true} der gerade angezeigten Layer; leer = kein Scan
FarmMonitor.soilFieldMask     = nil    -- flaches Boolean-Array [zi*res+xi+1] → true wenn Feld
FarmMonitor.paths             = {}
FarmMonitor.modInfoExported       = false
FarmMonitor.fillTypesExported   = false
FarmMonitor.animalFoodExported  = false
FarmMonitor.feedingRobotDebugExported = false
FarmMonitor.productionDebugExported = false
FarmMonitor.contractDebugExported = false
FarmMonitor.strategyDebugExported = false
FarmMonitor.aiRoadsDebugExported = false
FarmMonitor.cropStatesExported = false
FarmMonitor.storeCatalogDebugExported = false
FarmMonitor.fruitTypesExported  = false
FarmMonitor.storeCatalogExported = false
FarmMonitor.mapMetaExported     = false
FarmMonitor.aiRoadsExported     = false
FarmMonitor.fieldMetaExported   = false
FarmMonitor.hotspotsExported          = false
FarmMonitor.buildingsSignature        = nil    -- sorted uniqueIds of the last buildings.json export
FarmMonitor.vehicleCategoriesExported = false
FarmMonitor.autoDriveMarkersExported  = false
FarmMonitor.savegameName        = nil
FarmMonitor.savegameId          = nil
FarmMonitor.savegameDirectory   = nil
FarmMonitor.savegameInfoReady   = false  -- true once savegame info is known (server: after XML read; client: after event or timeout)
FarmMonitor.savegameInfoTimeout = 10000  -- ms: give up waiting for server event after this long
FarmMonitor.savegameRequestSent = false  -- true once client has sent FarmMonitorRequestEvent to server
FarmMonitor.palletInfoCache     = nil  -- built once per session by buildPalletInfoCache()

addModEventListener(FarmMonitor)

-- ---------------------------------------------------------------------------
-- Network Event: Savegame Info (Server → Client on join)
-- ---------------------------------------------------------------------------

FarmMonitorSavegameEvent = {}
FarmMonitorSavegameEvent_mt = Class(FarmMonitorSavegameEvent, Event)
InitEventClass(FarmMonitorSavegameEvent, "FarmMonitorSavegameEvent")

function FarmMonitorSavegameEvent.emptyNew()
    return Event.new(FarmMonitorSavegameEvent_mt)
end

function FarmMonitorSavegameEvent.new(savegameName, savegameId)
    local self = FarmMonitorSavegameEvent.emptyNew()
    self.savegameName = savegameName or "unknown"
    self.savegameId   = savegameId   or "unknown"
    return self
end

function FarmMonitorSavegameEvent:writeStream(streamId, connection)
    streamWriteString(streamId, self.savegameName)
    streamWriteString(streamId, self.savegameId)
end

function FarmMonitorSavegameEvent:readStream(streamId, connection)
    self.savegameName = streamReadString(streamId)
    self.savegameId   = streamReadString(streamId)
    self:run(connection)
end

function FarmMonitorSavegameEvent:run(connection)
    -- Called on the client after receiving the event from the server
    FarmMonitor.savegameName      = self.savegameName
    FarmMonitor.savegameId        = self.savegameId
    FarmMonitor.savegameInfoReady = true
    print("[FarmMonitor] Received savegame info from server: name=" .. self.savegameName .. " id=" .. self.savegameId)
end

-- ---------------------------------------------------------------------------
-- Network Event: Request savegame info (Client → Server)
-- ---------------------------------------------------------------------------

FarmMonitorRequestEvent = {}
FarmMonitorRequestEvent_mt = Class(FarmMonitorRequestEvent, Event)
InitEventClass(FarmMonitorRequestEvent, "FarmMonitorRequestEvent")

function FarmMonitorRequestEvent.emptyNew()
    return Event.new(FarmMonitorRequestEvent_mt)
end

function FarmMonitorRequestEvent.new()
    return FarmMonitorRequestEvent.emptyNew()
end

function FarmMonitorRequestEvent:writeStream(streamId, connection)
    -- no payload needed
end

function FarmMonitorRequestEvent:readStream(streamId, connection)
    self:run(connection)
end

function FarmMonitorRequestEvent:run(connection)
    -- Called on the SERVER when a client requests savegame info
    if FarmMonitor.savegameName ~= nil and FarmMonitor.savegameId ~= nil then
        connection:sendEvent(FarmMonitorSavegameEvent.new(FarmMonitor.savegameName, FarmMonitor.savegameId))
        print("[FarmMonitor] Sent savegame info to requesting client: " .. FarmMonitor.savegameId)
    else
        print("[FarmMonitor] RequestEvent received but savegame info not yet available")
    end
end

-- ---------------------------------------------------------------------------
-- Network Event: Forward AD command (Client → Server)
-- ---------------------------------------------------------------------------
-- Problem: rootNode handles are process-local — the same vehicle has a
-- different rootNode on the client (e.g. 471894) and on the server (e.g. 338812).
-- Therefore findVehicleByNodeId() always fails when run on the server with a
-- client-side rootNode ID.
--
-- Solution: FarmMonitorADCommandEvent forwards the full IPC cmd table from the
-- client to the server via FS25's built-in network stream. On the server the
-- command is executed with authority using resolveVehicle(), which uses
-- NetworkUtil.getObject(netId) — a network-synchronised ID that is identical
-- on client and server in all scenarios:
--   • Singleplayer:          client = server → both paths work
--   • Non-dedicated MP:      host runs server + client in same process → works
--   • Dedicated server:      separate processes → netId is the only correct path
--
-- In SP the if-guard (g_server == nil and g_client ~= nil) is false, so the
-- event is never sent and the command runs locally without any overhead.

FarmMonitorADCommandEvent = {}
FarmMonitorADCommandEvent_mt = Class(FarmMonitorADCommandEvent, Event)
InitEventClass(FarmMonitorADCommandEvent, "FarmMonitorADCommandEvent")

function FarmMonitorADCommandEvent.emptyNew()
    return Event.new(FarmMonitorADCommandEvent_mt)
end

function FarmMonitorADCommandEvent.new(cmd)
    local self = FarmMonitorADCommandEvent.emptyNew()
    self.cmd = cmd
    return self
end

function FarmMonitorADCommandEvent:writeStream(streamId, connection)
    streamWriteString(streamId, self.cmd.cmd      or "")
    streamWriteString(streamId, self.cmd.uniqueId or "")
    streamWriteString(streamId, self.cmd.netId    or "")  -- NetworkUtil object ID (MP-safe, same on all processes)
    streamWriteString(streamId, self.cmd.mode     or "")
    streamWriteString(streamId, self.cmd.marker1  or "")
    streamWriteString(streamId, self.cmd.marker2  or "")
    streamWriteString(streamId, self.cmd.fillType or "")
    streamWriteString(streamId, self.cmd.setting  or "")  -- for autodrive.setting
    streamWriteString(streamId, self.cmd.value    or "")  -- for setting/loopCounter/speedLimit
end

function FarmMonitorADCommandEvent:readStream(streamId, connection)
    self.cmd = {
        cmd      = streamReadString(streamId),
        uniqueId = streamReadString(streamId),
        netId    = streamReadString(streamId),
        mode     = streamReadString(streamId),
        marker1  = streamReadString(streamId),
        marker2  = streamReadString(streamId),
        fillType = streamReadString(streamId),
        setting  = streamReadString(streamId),
        value    = streamReadString(streamId),
    }
    self:run(connection)
end

function FarmMonitorADCommandEvent:run(connection)
    -- Called on the server: execute the AD command with server authority.
    -- resolveVehicle() uses netId (NetworkUtil) as primary lookup, rootNode as fallback.
    print("[FarmMonitor] FarmMonitorADCommandEvent received on server, dispatching: " .. tostring(self.cmd.cmd))
    local ok, err = pcall(FarmMonitor.dispatchCommand, FarmMonitor, self.cmd)
    if not ok then
        print("[FarmMonitor] FarmMonitorADCommandEvent dispatch error: " .. tostring(err))
    end
end

-- ---------------------------------------------------------------------------
-- FarmMonitorSpawnPalletsEvent
-- Forwards production.spawnPallets from a pure MP-client to the server.
--
-- Uses NetworkUtil.writeNodeObject/readNodeObject for the ProductionPoint
-- object — the same approach as PSC's own productionStorageControl_EventSpawn.
-- This avoids the getPlaceableByUniqueId() lookup on the server, which fails
-- on Dedicated Servers because client-side uniqueIds don't resolve there.
-- ---------------------------------------------------------------------------

FarmMonitorSpawnPalletsEvent = {}
FarmMonitorSpawnPalletsEvent_mt = Class(FarmMonitorSpawnPalletsEvent, Event)
InitEventClass(FarmMonitorSpawnPalletsEvent, "FarmMonitorSpawnPalletsEvent")

function FarmMonitorSpawnPalletsEvent.emptyNew()
    return Event.new(FarmMonitorSpawnPalletsEvent_mt)
end

function FarmMonitorSpawnPalletsEvent.new(pp, farmId, fillTypeIndex, pendingLiters, width, height, length, capacity, customEnvironment, amount)
    local self = FarmMonitorSpawnPalletsEvent.emptyNew()
    self.pp               = pp
    self.farmId           = farmId
    self.fillTypeIndex    = fillTypeIndex
    self.pendingLiters    = pendingLiters
    self.width            = width
    self.height           = height
    self.length           = length
    self.capacity         = capacity
    self.customEnvironment = customEnvironment
    self.amount           = amount
    return self
end

function FarmMonitorSpawnPalletsEvent:writeStream(streamId, connection)
    NetworkUtil.writeNodeObject(streamId, self.pp)
    streamWriteInt32(streamId,   self.farmId)
    streamWriteInt32(streamId,   self.fillTypeIndex)
    streamWriteInt32(streamId,   math.floor(self.pendingLiters))
    streamWriteFloat32(streamId, self.width)
    streamWriteFloat32(streamId, self.height)
    streamWriteFloat32(streamId, self.length)
    streamWriteFloat32(streamId, self.capacity)
    local hasEnv = self.customEnvironment ~= nil
    streamWriteBool(streamId, hasEnv)
    if hasEnv then streamWriteString(streamId, self.customEnvironment) end
    streamWriteFloat32(streamId, self.amount)
end

function FarmMonitorSpawnPalletsEvent:readStream(streamId, connection)
    self.pp            = NetworkUtil.readNodeObject(streamId)
    self.farmId        = streamReadInt32(streamId)
    self.fillTypeIndex = streamReadInt32(streamId)
    self.pendingLiters = streamReadInt32(streamId)
    self.width         = streamReadFloat32(streamId)
    self.height        = streamReadFloat32(streamId)
    self.length        = streamReadFloat32(streamId)
    self.capacity      = streamReadFloat32(streamId)
    if streamReadBool(streamId) then
        self.customEnvironment = streamReadString(streamId)
    end
    self.amount = streamReadFloat32(streamId)
    self:run(connection)
end

function FarmMonitorSpawnPalletsEvent:run(connection)
    -- pp is already resolved via NetworkUtil — no uniqueId lookup needed
    print("[FarmMonitor] FarmMonitorSpawnPalletsEvent: spawning " .. tostring(self.amount) .. " pallet(s)")
    local ok, err = pcall(function()
        self.pp:ReceiveSpawnEvent(
            self.farmId, self.fillTypeIndex, self.pendingLiters,
            self.width, self.height, self.length,
            self.capacity, 1, self.customEnvironment,
            nil, self.amount, 0, 0, 0
        )
    end)
    if not ok then
        print("[FarmMonitor] FarmMonitorSpawnPalletsEvent error: " .. tostring(err))
    end
end

-- ---------------------------------------------------------------------------
-- Lifecycle
-- ---------------------------------------------------------------------------

function FarmMonitor:loadMap(name)
    local outputDir = getUserProfileAppPath() .. "modSettings/" .. modName .. "/"
    createFolder(outputDir)

    FarmMonitor.paths.silos        = outputDir .. "silos.json"
    FarmMonitor.paths.productions  = outputDir .. "productions.json"
    FarmMonitor.paths.husbandries  = outputDir .. "husbandries.json"
    FarmMonitor.paths.fillTypes    = outputDir .. "fillTypes.json"
    FarmMonitor.paths.animalFood   = outputDir .. "animalFood.json"
    FarmMonitor.paths.feedingRobotDebug = outputDir .. "feedingRobotDebug.json"
    FarmMonitor.paths.productionDebug = outputDir .. "productionDebug.json"
    FarmMonitor.paths.contractDebug = outputDir .. "contractDebug.json"
    FarmMonitor.paths.strategyDebug = outputDir .. "strategyDebug.json"
    FarmMonitor.paths.aiRoadsDebug = outputDir .. "aiRoadsDebug.json"
    FarmMonitor.paths.cropStates = outputDir .. "cropStates.json"
    FarmMonitor.paths.cropLiveDir = outputDir .. "cropLive/"
    FarmMonitor.paths.soilDumpDir = outputDir .. "soilDump/"
    FarmMonitor.paths.storeCatalogDebug = outputDir .. "storeCatalogDebug.json"
    FarmMonitor.paths.goods        = outputDir .. "goods.json"
    FarmMonitor.paths.fields       = outputDir .. "fields.json"
    FarmMonitor.paths.fieldMeta    = outputDir .. "fieldMeta.json"
    FarmMonitor.paths.fruitTypes   = outputDir .. "fruitTypes.json"
    FarmMonitor.paths.storeCatalog = outputDir .. "storeCatalog.json"
    FarmMonitor.paths.mapMeta      = outputDir .. "mapMeta.json"
    FarmMonitor.paths.hotspots     = outputDir .. "hotspots.json"
    FarmMonitor.paths.buildings    = outputDir .. "buildings.json"
    FarmMonitor.paths.places       = outputDir .. "places.json"
    FarmMonitor.paths.aiRoads      = outputDir .. "aiRoads.json"
    FarmMonitor.paths.vehicles     = outputDir .. "vehicles.json"
    FarmMonitor.paths.vehicleMeta       = outputDir .. "vehicleMeta.json"
    FarmMonitor.paths.vehicleCategories = outputDir .. "vehicleCategories.json"
    FarmMonitor.paths.autoDriveMarkers  = outputDir .. "autoDriveMarkers.json"
    FarmMonitor.paths.modInfo           = outputDir .. "modInfo.json"
    FarmMonitor.paths.weather           = outputDir .. "weather.json"
    FarmMonitor.paths.farm              = outputDir .. "farm.json"
    FarmMonitor.paths.missions          = outputDir .. "missions.json"
    FarmMonitor.paths.status            = outputDir .. "status.json"
    FarmMonitor.paths.commandsXml = outputDir .. "commands.xml"
    FarmMonitor.paths.commandsAck = outputDir .. "commands.ack"
    FarmMonitor.paths.config      = outputDir .. "config.xml"
    FarmMonitor.paths.outputDir   = outputDir
    FarmMonitor:loadConfig()

    local function onUnitSettingChanged()
        FarmMonitor.modInfoExported = false
    end
    local unitSettings = {
        GameSettings.SETTING.USE_MILES,
        GameSettings.SETTING.USE_FAHRENHEIT,
        GameSettings.SETTING.USE_ACRE,
        GameSettings.SETTING.MONEY_UNIT,
    }
    for _, setting in ipairs(unitSettings) do
        g_messageCenter:subscribe(MessageType.SETTING_CHANGED[setting], onUnitSettingChanged, FarmMonitor)
    end
    -- A game worker's stop and its reason (worker done signal).
    if MessageType.AI_JOB_STOPPED ~= nil then
        pcall(function() g_messageCenter:subscribe(MessageType.AI_JOB_STOPPED, FarmMonitor.onAIJobStopped, FarmMonitor) end)
    end

    FarmMonitor:registerPauseListener()

    print("[FarmMonitor] Mod loaded. Output directory: " .. outputDir)
end

-- Pause marker (status.json). A paused game stops calling update(): BaseMission
-- returns before the mod listeners while not isRunning, so every export goes
-- quiet and the dashboard could not tell a pause from a closed game. The
-- mission's pause listeners still fire on each pause change (doPauseGame /
-- doUnpauseGame call callbackFunc(target, paused)), in SP and on MP clients
-- (GamePauseEvent), so the marker is written there.
function FarmMonitor:writePauseMarker(paused)
    if g_dedicatedServer ~= nil or FarmMonitor.paths.status == nil then return end
    FarmMonitor:writeJSON(FarmMonitor.paths.status, FarmMonitor.obj(
        "paused", paused == true,
        "at",     getDate("%Y-%m-%dT%H:%M:%S")
    ))
end

function FarmMonitor:onGamePaused(isPaused)
    FarmMonitor:writePauseMarker(isPaused)
end

function FarmMonitor:registerPauseListener()
    local mission = g_currentMission
    if mission == nil or type(mission.addPauseListeners) ~= "function" then return end
    local ok, err = pcall(mission.addPauseListeners, mission, FarmMonitor, FarmMonitor.onGamePaused)
    if not ok then
        print("[FarmMonitor] WARNING: could not register pause listener: " .. tostring(err))
        return
    end
    FarmMonitor:writePauseMarker(mission.paused == true)
end

function FarmMonitor:loadConfig()
    local path = FarmMonitor.paths.config
    local defaults = {
        mainInterval     = 10,
        vehicleInterval  = 2,
        fieldInterval    = 60,
        cropLiveInterval = 10,
        soilDumpInterval = 10,
        weatherInterval  = 30,
        commandInterval  = 1,
        soilResolution   = 128,
        soilRowsPerTick  = 2,
        perfLogEnabled   = false,
    }

    local cfg = {}
    if fileExists(path) then
        local ok, err = pcall(function()
            local xmlId = loadXMLFile("FMConfig", path)
            if xmlId == nil or xmlId == 0 then error("loadXMLFile failed") end
            local function getInt(key, default)
                local v = getXMLInt(xmlId, "farmMonitor." .. key)
                return (v ~= nil and v > 0) and v or default
            end
            cfg.mainInterval    = getInt("exportIntervals.main#seconds",    defaults.mainInterval)
            cfg.vehicleInterval = getInt("exportIntervals.vehicles#seconds", defaults.vehicleInterval)
            cfg.fieldInterval   = getInt("exportIntervals.fields#seconds",   defaults.fieldInterval)
            -- Optional and hidden: no Settings row, not in the default file.
            cfg.cropLiveInterval = getInt("exportIntervals.cropLive#seconds", defaults.cropLiveInterval)
            cfg.soilDumpInterval = getInt("exportIntervals.soilDump#seconds", defaults.soilDumpInterval)
            cfg.weatherInterval = getInt("exportIntervals.weather#seconds",  defaults.weatherInterval)
            cfg.commandInterval = getInt("exportIntervals.commands#seconds", defaults.commandInterval)
            cfg.soilResolution  = getInt("soilMap.resolution#value",         defaults.soilResolution)
            cfg.soilRowsPerTick = getInt("soilMap.rowsPerTick#value",        defaults.soilRowsPerTick)
            local perfVal = getXMLBool(xmlId, "farmMonitor.performanceLog#enabled")
            cfg.perfLogEnabled  = perfVal == true
            delete(xmlId)
        end)
        if not ok then
            print("[FarmMonitor] WARNING: Could not read config.xml, using defaults. Error: " .. tostring(err))
            cfg = defaults
        end
    else
        cfg = defaults
        -- Write default config so user can discover and edit it
        local f = io.open(path, "w")
        if f then
            f:write('<?xml version="1.0" encoding="utf-8"?>\n')
            f:write('<farmMonitor>\n')
            f:write('    <!-- Export intervals in seconds -->\n')
            f:write('    <exportIntervals>\n')
            f:write('        <main seconds="'     .. defaults.mainInterval     .. '"/>\n')
            f:write('        <vehicles seconds="' .. defaults.vehicleInterval  .. '"/>\n')
            f:write('        <fields seconds="'   .. defaults.fieldInterval    .. '"/>\n')
            f:write('        <weather seconds="'  .. defaults.weatherInterval  .. '"/>\n')
            f:write('        <commands seconds="' .. defaults.commandInterval  .. '"/>\n')
            f:write('    </exportIntervals>\n')
            f:write('    <!-- Soil map quality: resolution 64/128/256, rowsPerTick 1-8 -->\n')
            f:write('    <soilMap>\n')
            f:write('        <resolution value="'   .. defaults.soilResolution  .. '"/>\n')
            f:write('        <rowsPerTick value="'  .. defaults.soilRowsPerTick .. '"/>\n')
            f:write('    </soilMap>\n')
            f:write('    <!-- Performance logging: writes perf.csv to modSettings folder -->\n')
            f:write('    <performanceLog enabled="false"/>\n')
            f:write('</farmMonitor>\n')
            f:close()
            print("[FarmMonitor] Created default config.xml at: " .. path)
        end
    end

    -- Apply to runtime variables (convert seconds → milliseconds)
    FarmMonitor.updateInterval      = cfg.mainInterval    * 1000
    FarmMonitor.vehicleInterval     = cfg.vehicleInterval * 1000
    FarmMonitor.fieldInterval       = cfg.fieldInterval   * 1000
    FarmMonitor.cropLiveInterval    = cfg.cropLiveInterval * 1000
    FarmMonitor.soilDumpInterval    = cfg.soilDumpInterval * 1000
    FarmMonitor.weatherInterval     = cfg.weatherInterval * 1000
    FarmMonitor.commandInterval     = cfg.commandInterval * 1000
    FarmMonitor.soilResolution      = cfg.soilResolution
    FarmMonitor.soilRowsPerTick     = cfg.soilRowsPerTick
    FarmMonitor.perfLogEnabled      = cfg.perfLogEnabled
    FarmMonitor.perfIdleTimer       = 0

    print("[FarmMonitor] Config loaded:")
    print(string.format("[FarmMonitor]   Haupt-Export    : %d s", cfg.mainInterval))
    print(string.format("[FarmMonitor]   Fahrzeuge       : %d s", cfg.vehicleInterval))
    print(string.format("[FarmMonitor]   Felder          : %d s", cfg.fieldInterval))
    print(string.format("[FarmMonitor]   Crop-Live-Scan  : %d s", cfg.cropLiveInterval))
    print(string.format("[FarmMonitor]   Soil-Dump       : %d s", cfg.soilDumpInterval))
    print(string.format("[FarmMonitor]   Wetter          : %d s", cfg.weatherInterval))
    print(string.format("[FarmMonitor]   IPC-Commands    : %d s", cfg.commandInterval))
    print(string.format("[FarmMonitor]   Soil-Aufloesung : %d px", cfg.soilResolution))
    print(string.format("[FarmMonitor]   Soil-RowsPerTick: %d", cfg.soilRowsPerTick))
    print(string.format("[FarmMonitor]   Perf-Logging    : %s", cfg.perfLogEnabled and "an" or "aus"))
end

local function appendPerfLine(fn, modMs, frameDt)
    local ts = getDate("%Y-%m-%dT%H:%M:%S")
    local dtStr = frameDt ~= nil and string.format(" dt=%.1fms", frameDt) or ""
    print(string.format("[FarmMonitor] PERF %s %s: %.1fms%s", ts, fn, modMs, dtStr))
end

function FarmMonitor:deleteMap()
    local mission = g_currentMission
    if mission ~= nil and type(mission.removePauseListeners) == "function" then
        pcall(mission.removePauseListeners, mission, FarmMonitor)
    end
    FarmMonitor:writePauseMarker(false)
end

function FarmMonitor:update(dt)
    if g_currentMission == nil or not g_currentMission.isMissionStarted then
        return
    end

    -- Detect savegame change: reset state so files are re-exported for the new savegame
    local currentDir = g_currentMission.missionInfo and g_currentMission.missionInfo.savegameDirectory
    if currentDir ~= FarmMonitor.savegameDirectory then
        FarmMonitor.savegameDirectory  = currentDir
        FarmMonitor.savegameName        = nil
        FarmMonitor.savegameId          = nil
        FarmMonitor.savegameInfoReady   = false
        FarmMonitor.savegameInfoTimeout = 10000
        FarmMonitor.savegameRequestSent = false
        FarmMonitor.fillTypesExported  = false
        FarmMonitor.animalFoodExported = false
        FarmMonitor.feedingRobotDebugExported = false
        FarmMonitor.productionDebugExported = false
        FarmMonitor.contractDebugExported = false
        FarmMonitor.strategyDebugExported = false
        FarmMonitor.aiRoadsDebugExported = false
        FarmMonitor.cropStatesExported = false
        FarmMonitor.cropLiveJob = nil
        FarmMonitor.cropLiveSince = nil
        FarmMonitor.soilDump = nil
        FarmMonitor.soilProbe = nil
        FarmMonitor.soilProbeClock = 0
        FarmMonitor.storeCatalogDebugExported = false
        FarmMonitor.fruitTypesExported = false
        FarmMonitor.storeCatalogExported = false
        FarmMonitor.mapMetaExported    = false
        FarmMonitor.aiRoadsExported    = false
        FarmMonitor.fieldMetaExported  = false
        FarmMonitor.hotspotsExported          = false
        FarmMonitor.buildingsSignature        = nil
        FarmMonitor.vehicleCategoriesExported = false
        FarmMonitor.autoDriveLastMaxId        = 0
        FarmMonitor.autoDriveMarkerCache      = nil
        FarmMonitor.autoDriveRetryTimer       = 4500  -- ersten Versuch nach 0.5s
        FarmMonitor.timer              = 0
        FarmMonitor.fieldTimer         = FarmMonitor.fieldInterval      -- trigger field export on next tick
        FarmMonitor.soilState          = nil                             -- reset incremental soil export
        FarmMonitor.vehicleMetaTimer   = FarmMonitor.vehicleMetaInterval -- trigger meta export on next tick
    end

    if not FarmMonitor.savegameInfoReady then
        if g_server ~= nil then
            -- Singleplayer, MP host, or Dedicated Server: read directly from careerSavegame.xml
            FarmMonitor.savegameName, FarmMonitor.savegameId = FarmMonitor:readSavegameInfo()
            if FarmMonitor.savegameId == nil then
                -- savegameDirectory not yet available (new unsaved game) — use fallback and retry next tick
                local mi = g_currentMission and g_currentMission.missionInfo
                FarmMonitor.savegameName = FarmMonitor.savegameName or "unknown"
                FarmMonitor.savegameId   = ((mi and mi.mapId) or "unknown") .. "_unsaved"
                print("[FarmMonitor] savegameDirectory not yet set, using fallback id: " .. FarmMonitor.savegameId)
            end
            FarmMonitor.savegameInfoReady = true
        else
            -- MP client: request savegame info from server (pull model).
            if not FarmMonitor.savegameRequestSent and g_client ~= nil then
                local serverConn = g_client:getServerConnection()
                if serverConn ~= nil then
                    serverConn:sendEvent(FarmMonitorRequestEvent.new())
                    FarmMonitor.savegameRequestSent = true
                    print("[FarmMonitor] Sent savegame info request to server")
                end
            end
            -- Count down timeout — if it expires, proceed with fallbacks so exports aren't blocked forever.
            FarmMonitor.savegameInfoTimeout = FarmMonitor.savegameInfoTimeout - dt
            if FarmMonitor.savegameInfoTimeout <= 0 then
                local missionInfo = g_currentMission.missionInfo
                FarmMonitor.savegameName      = "unknown"
                FarmMonitor.savegameId        = ((missionInfo and missionInfo.mapId) or "unknown") .. "_unknown"
                FarmMonitor.savegameInfoReady = true
                print("[FarmMonitor] WARNING: Timed out waiting for savegame info from server, using fallbacks")
            end
            return  -- don't export anything yet
        end
    end

    -- Dedicated Server: savegame info is now set (so onClientJoined can send it),
    -- but skip all file exports — no local player, no output directory needed.
    if g_dedicatedServer ~= nil then return end

    if not FarmMonitor.modInfoExported then
        FarmMonitor:exportModInfo()
        FarmMonitor.modInfoExported = true
    end

    if not FarmMonitor.fillTypesExported then
        FarmMonitor:exportFillTypes()
        FarmMonitor.fillTypesExported = true
    end

    if not FarmMonitor.storeCatalogExported then
        FarmMonitor:exportStoreCatalog()
    end

    if not FarmMonitor.fruitTypesExported then
        FarmMonitor:exportFruitTypes()
        FarmMonitor.fruitTypesExported = true
    end

    if not FarmMonitor.animalFoodExported then
        FarmMonitor:exportAnimalFood()
        FarmMonitor.animalFoodExported = true
    end

    if not FarmMonitor.feedingRobotDebugExported then
        FarmMonitor:exportFeedingRobotDebug()
    end

    if not FarmMonitor.productionDebugExported then
        FarmMonitor:exportProductionDebug()
    end
    if not FarmMonitor.contractDebugExported then
        FarmMonitor:exportContractDebug()
    end
    if not FarmMonitor.strategyDebugExported then
        FarmMonitor:exportStrategyDebug()
    end
    if not FarmMonitor.aiRoadsDebugExported then
        FarmMonitor:exportAIRoadsDebug()
    end
    if not FarmMonitor.cropStatesExported then
        FarmMonitor:exportCropStates()
    end
    if not FarmMonitor.storeCatalogDebugExported then
        FarmMonitor:exportStoreCatalogDebug()
    end

    if not FarmMonitor.mapMetaExported then
        FarmMonitor:exportMapMeta()
        FarmMonitor.mapMetaExported = true
    end

    if not FarmMonitor.aiRoadsExported then
        FarmMonitor:exportAIRoads()
    end

    if not FarmMonitor.fieldMetaExported then
        FarmMonitor:exportFieldMeta()
        FarmMonitor.fieldMetaExported = true
    end

    if not FarmMonitor.hotspotsExported then
        FarmMonitor:exportHotspots()
        FarmMonitor.hotspotsExported = true
    end

    if FarmMonitor.buildingsSignature == nil then
        FarmMonitor:exportBuildingsIfChanged()
    end

    -- vehicleCategories: retry each tick until shop system is ready
    if not FarmMonitor.vehicleCategoriesExported then
        if FarmMonitor:exportVehicleCategories() then
            FarmMonitor.vehicleCategoriesExported = true
        end
    end

    FarmMonitor.autoDriveRetryTimer = (FarmMonitor.autoDriveRetryTimer or 0) + dt
    if FarmMonitor.autoDriveRetryTimer >= 60000 then  -- alle 60 Sekunden prüfen
        FarmMonitor.autoDriveRetryTimer = 0
        FarmMonitor:exportAutoDriveMarkers()
    end

    local perfOn = FarmMonitor.perfLogEnabled
    local heavyFrame = false
    local t0

    FarmMonitor.timer = FarmMonitor.timer + dt
    if FarmMonitor.timer >= FarmMonitor.updateInterval then
        FarmMonitor.timer = 0
        t0 = perfOn and getTime() or nil
        FarmMonitor:collectAndSave()
        FarmMonitor:exportBuildingsIfChanged()
        if perfOn then appendPerfLine("collect", getTime() - t0, dt) end
        heavyFrame = true
    end

    FarmMonitor.fieldTimer = FarmMonitor.fieldTimer + dt
    if FarmMonitor.fieldTimer >= FarmMonitor.fieldInterval then
        FarmMonitor.fieldTimer = 0
        t0 = perfOn and getTime() or nil
        FarmMonitor:collectAndSaveFields()
        if perfOn then appendPerfLine("fields", getTime() - t0, dt) end
        heavyFrame = true
    end

    -- Live PF maps, only while a browser shows PF data.
    FarmMonitor:tickPFLive(dt)
    -- Live crop state, only while a browser shows the crop state layer.
    FarmMonitor:tickCropLive(dt)
    -- Soil map dumps, only while a browser shows a soil layer; the session's
    -- dump probe goes first.
    if not FarmMonitor:tickSoilProbe(dt) then FarmMonitor:tickSoilDump(dt) end

    FarmMonitor.vehicleTimer = FarmMonitor.vehicleTimer + dt
    if FarmMonitor.vehicleTimer >= FarmMonitor.vehicleInterval then
        FarmMonitor.vehicleTimer = 0
        t0 = perfOn and getTime() or nil
        FarmMonitor:collectAndSaveVehicles()
        if perfOn then appendPerfLine("vehicles", getTime() - t0, dt) end
        heavyFrame = true
    end

    FarmMonitor.vehicleMetaTimer = FarmMonitor.vehicleMetaTimer + dt
    if FarmMonitor.vehicleMetaTimer >= FarmMonitor.vehicleMetaInterval then
        FarmMonitor.vehicleMetaTimer = 0
        t0 = perfOn and getTime() or nil
        FarmMonitor:collectAndSaveVehicleMeta()
        if perfOn then appendPerfLine("vehicleMeta", getTime() - t0, dt) end
        heavyFrame = true
    end

    FarmMonitor.commandTimer = FarmMonitor.commandTimer + dt
    if FarmMonitor.commandTimer >= FarmMonitor.commandInterval then
        FarmMonitor.commandTimer = 0
        t0 = perfOn and getTime() or nil
        FarmMonitor:processCommands()
        if perfOn then appendPerfLine("commands", getTime() - t0, dt) end
        heavyFrame = true
    end

    FarmMonitor.weatherTimer = FarmMonitor.weatherTimer + dt
    if FarmMonitor.weatherTimer >= FarmMonitor.weatherInterval then
        FarmMonitor.weatherTimer = 0
        t0 = perfOn and getTime() or nil
        FarmMonitor:collectAndSaveWeather()
        if perfOn then appendPerfLine("weather", getTime() - t0, dt) end
        heavyFrame = true
    end

    -- Incremental soil layer export: runs every tick, samples a few rows at a time
    if FarmMonitor.soilState == nil then
        FarmMonitor.soilState = FarmMonitor:initSoilState()
    end
    if FarmMonitor.soilState ~= nil then
        FarmMonitor:stepSoilExport()
    end

    -- Idle baseline: sample frame dt every 5 s on frames with no heavy mod work
    if perfOn and not heavyFrame then
        FarmMonitor.perfIdleTimer = FarmMonitor.perfIdleTimer + dt
        if FarmMonitor.perfIdleTimer >= 5000 then
            FarmMonitor.perfIdleTimer = 0
            appendPerfLine("idle", 0, dt)
        end
    end

end

function FarmMonitor:draw() end
function FarmMonitor:mouseEvent(posX, posY, isDown, isUp, button) end
function FarmMonitor:keyEvent(unicode, sym, modifier, isDown) end

-- ---------------------------------------------------------------------------
-- Data collection
-- ---------------------------------------------------------------------------

function FarmMonitor:writeJSON(path, data)
    local file = io.open(path, "w")
    if file then
        file:write(FarmMonitor:encodeJSON(data))
        file:close()
    else
        print("[FarmMonitor] ERROR: Could not open file: " .. path)
    end
end

-- ---------------------------------------------------------------------------
-- Contracts (missions.json) and per-tool work info for vehicleMeta.json
-- Spec: docs/specs/2026-11-28-contracts-module-design.md
-- ---------------------------------------------------------------------------

local function safeCall(obj, method, ...)
    if obj == nil or type(obj[method]) ~= "function" then return nil end
    local ok, a = pcall(obj[method], obj, ...)
    if ok then return a end
    return nil
end

local function sortedNames(set)
    local out = FarmMonitor.arr()
    for name in pairs(set) do table.insert(out, name) end
    table.sort(out)
    return out
end

-- Working speed (the tool's speed limit), the WorkAreaType names of its
-- working areas, and the fill type names a sprayer accepts. nil for a
-- vehicle without working areas.
function FarmMonitor:getToolWorkInfo(vehicle)
    local areas = vehicle.spec_workArea ~= nil and vehicle.spec_workArea.workAreas or nil
    if areas == nil or #areas == 0 then return nil end
    local types = {}
    for _, area in ipairs(areas) do
        local name = type(area.type) == "number" and safeCall(g_workAreaTypeManager, "getWorkAreaTypeNameByIndex", area.type) or nil
        if name ~= nil and name ~= "AUXILIARY" and name ~= "DEFAULT" then types[name] = true end
    end
    local info = { workSpeed = vehicle.speedLimit, workAreaTypes = sortedNames(types) }
    local spray = vehicle.spec_sprayer ~= nil and vehicle.spec_sprayer.supportedSprayTypes or nil
    if spray ~= nil then
        local fills = {}
        for _, index in pairs(spray) do
            local name = safeCall(g_fillTypeManager, "getFillTypeNameByIndex", index)
            if name ~= nil then fills[name] = true end
        end
        info.sprayFillTypes = sortedNames(fills)
    end
    return info
end

-- Working width and speed of a store item, from its specs. The specs are
-- loaded on demand by the shop, so they are loaded here when missing.
-- A width may be given as a number or as a table with a width field.
function FarmMonitor:storeWorkSpecs(item)
    if item == nil then return nil, nil end
    if item.specs == nil and StoreItemUtil ~= nil and type(StoreItemUtil.loadSpecsFromXML) == "function" then
        pcall(StoreItemUtil.loadSpecsFromXML, item)
    end
    local specs = item.specs
    if type(specs) ~= "table" then return nil, nil end
    local width = specs.workingWidth
    if type(width) == "table" then width = width.width or width[1] end
    if type(width) ~= "number" then width = nil end
    local speed = type(specs.speedLimit) == "number" and specs.speedLimit or nil
    return width, speed
end

-- Every contract still open to the player, with the game's own reward and
-- lease cost (getReward / getVehicleCosts), its field and accepted work area
-- types, and the machines it offers to lease.
function FarmMonitor:collectMissions()
    local env = g_currentMission.environment
    local out = FarmMonitor.obj(
        "savegameId", FarmMonitor.savegameId,
        "gameDay",    env ~= nil and env.currentMonotonicDay or nil,
        "dayTime",    env ~= nil and env.dayTime or nil,
        "missions",   FarmMonitor.arr()
    )
    -- The game spawns leased machines at the shop's spawn places
    -- (AbstractMission:spawnVehicle), so the first one is where they start.
    local places = g_currentMission.storeSpawnPlaces
    local place = type(places) == "table" and places[1] or nil
    if type(place) == "table" then
        local x, z = place.startX or place.x, place.startZ or place.z
        if type(x) == "number" and type(z) == "number" then
            out.leaseOrigin = FarmMonitor.obj("x", x, "z", z)
            table.insert(out.__order, "leaseOrigin")
        end
    end
    for _, m in ipairs(safeCall(g_missionManager, "getMissions") or {}) do
        local open = m.farmId == nil and (MissionStatus == nil or m.status == MissionStatus.CREATED)
        if open then
            local types = {}
            for index, accepted in pairs(m.workAreaTypes or {}) do
                local name = accepted and safeCall(g_workAreaTypeManager, "getWorkAreaTypeNameByIndex", index) or nil
                if name ~= nil then types[name] = true end
            end
            local lease = FarmMonitor.arr()
            for _, v in ipairs(m.vehiclesToLoad or {}) do
                if v.filename ~= nil then
                    local item = safeCall(g_storeManager, "getItemByXMLFilename", v.filename)
                    local name = item ~= nil and item.name or v.filename:match("([^/\\]+)%.xml$") or v.filename
                    local width, speed = FarmMonitor:storeWorkSpecs(item)
                    table.insert(lease, FarmMonitor.obj("name", name, "category", item ~= nil and item.categoryName or nil,
                        "workWidth", width, "workSpeed", speed))
                end
            end
            local endDate = m.endDate or {}
            table.insert(out.missions, FarmMonitor.obj(
                "uniqueId",      m.uniqueId,
                "type",          safeCall(m, "getMissionTypeName"),
                "farmlandId",    safeCall(m.field, "getId"),
                "areaHa",        safeCall(m.field, "getAreaHa"),
                "reward",        safeCall(m, "getReward") or 0,
                "leaseCost",     safeCall(m, "getVehicleCosts") or 0,
                "endDay",        endDate.endDay,
                "endDayTime",    endDate.endDayTime,
                "workAreaTypes", sortedNames(types),
                "leaseVehicles", lease
            ))
        end
    end
    return out
end

-- What a tool can sow (spec_sowingMachine.seeds) and harvest
-- (spec_cutter.fruitTypes; for a mower, the crops of
-- spec_mower.fruitTypeConverters), as crop names, for the strategy module.
-- The game stores these as lists of fruit type indices, sets keyed by
-- index, or lists of fruit type objects. nil for a vehicle that does
-- neither.
local function fruitNamesOf(set)
    local names = {}
    for k, v in pairs(set or {}) do
        local index = (v == true) and k or v
        if type(index) == "table" then index = index.index end
        if type(index) == "number" and g_fruitTypeManager ~= nil then
            local ok, ft = pcall(g_fruitTypeManager.getFruitTypeByIndex, g_fruitTypeManager, index)
            if ok and ft ~= nil and ft.name ~= nil then names[ft.name] = true end
        end
    end
    local out = FarmMonitor.arr()
    for name in pairs(names) do table.insert(out, name) end
    table.sort(out)
    return out
end

-- What a tool sows and harvests according to its shop item's specs, as the
-- game's fruit type categories (seedFillTypes.categories,
-- fillTypes.fruitTypeCategoryNames) or crop names (fillTypes.fruitTypeNames),
-- upper case like data/maps/maps_fruitTypes.xml; the server expands the
-- categories into crops. Fields read in storeCatalogDebug.json on
-- 2026-11-28, where Géraud's header exported no crop through its
-- specialisation.
local function upperWords(s)
    local out = FarmMonitor.arr()
    if type(s) ~= "string" then return out end
    for w in s:gmatch("%S+") do table.insert(out, w:upper()) end
    return out
end

function FarmMonitor:getStoreItemCrops(storeItem)
    if storeItem == nil then return nil end
    if storeItem.specs == nil and StoreItemUtil ~= nil and type(StoreItemUtil.loadSpecsFromXML) == "function" then
        pcall(StoreItemUtil.loadSpecsFromXML, storeItem)
    end
    local specs = storeItem.specs or {}
    local fill = type(specs.fillTypes) == "table" and specs.fillTypes or {}
    local seed = type(specs.seedFillTypes) == "table" and specs.seedFillTypes or {}
    return {
        sowCategories     = upperWords(seed.categories),
        harvestCategories = upperWords(fill.fruitTypeCategoryNames),
        harvestFruitNames = upperWords(fill.fruitTypeNames),
    }
end

-- The shop catalogue for the strategy's equipment cost (storeCatalog.json,
-- once per session): items of the base game and DLCs, not mods, shown in
-- the shop, that sow, harvest or carry a header, with price, crops, the
-- vehicles they combine with (by xml file), working width and speed.
-- Spec: docs/specs/2026-11-28-strategy-equipment-cost-design.md
local function storeCatalogWanted(category)
    local c = tostring(category or ""):upper()
    return c:find("SEEDER", 1, true) or c:find("PLANTER", 1, true) or c:find("HARVESTER", 1, true)
        or c:find("CUTTER", 1, true) or c:find("MOWER", 1, true)
end

function FarmMonitor:collectStoreCatalog()
    local out = FarmMonitor.arr()
    for _, item in ipairs(g_storeManager ~= nil and g_storeManager:getItems() or {}) do
        if not item.isMod and item.showInStore ~= false and storeCatalogWanted(item.categoryName) then
            local crops = FarmMonitor:getStoreItemCrops(item)
            local specs = item.specs or {}
            local combos = FarmMonitor.arr()
            for _, c in pairs(type(specs.combinations) == "table" and specs.combinations or {}) do
                if type(c) == "table" and type(c.xmlFilename) == "string" then table.insert(combos, c.xmlFilename) end
            end
            table.sort(combos)
            local width = type(specs.workingWidth) == "table" and specs.workingWidth.width or nil
            table.insert(out, FarmMonitor.obj(
                "name",              item.name,
                "category",          item.categoryName,
                "price",             item.price,
                "dlc",               (item.dlcTitle ~= nil and item.dlcTitle ~= "") and item.dlcTitle or nil,
                "xml",               item.xmlFilename,
                "sowCategories",     crops.sowCategories,
                "harvestCategories", crops.harvestCategories,
                "harvestFruitNames", crops.harvestFruitNames,
                "combinations",      combos,
                "workingWidth",      type(width) == "number" and width or nil,
                "speedLimit",        type(specs.speedLimit) == "number" and specs.speedLimit or nil
            ))
        end
    end
    return out
end

function FarmMonitor:exportStoreCatalog()
    local placeables = g_currentMission.placeableSystem ~= nil and g_currentMission.placeableSystem.placeables or {}
    if #placeables == 0 then return end
    FarmMonitor.storeCatalogExported = true
    local ok, err = pcall(function()
        FarmMonitor:writeJSON(FarmMonitor.paths.storeCatalog, FarmMonitor.obj(
            "savegameId", FarmMonitor.savegameId,
            "items",      FarmMonitor:collectStoreCatalog()
        ))
    end)
    if not ok then print("[FarmMonitor] store catalogue export failed: " .. tostring(err)) end
end

function FarmMonitor:getToolFruits(vehicle)
    local seeds = vehicle.spec_sowingMachine ~= nil and vehicle.spec_sowingMachine.seeds or nil
    local cut = vehicle.spec_cutter ~= nil and vehicle.spec_cutter.fruitTypes or nil
    local mown = vehicle.spec_mower ~= nil and vehicle.spec_mower.fruitTypeConverters or nil
    if seeds == nil and cut == nil and mown == nil then return nil end
    local harvest = {}
    for _, i in pairs(cut or {}) do table.insert(harvest, i) end
    for k, v in pairs(cut or {}) do if v == true then table.insert(harvest, k) end end
    for k in pairs(mown or {}) do table.insert(harvest, k) end
    return { sowFruits = fruitNamesOf(seeds), harvestFruits = fruitNamesOf(harvest) }
end

function FarmMonitor:collectAndSave()
    local ok, err = pcall(function()
        local ts           = getDate("%Y-%m-%dT%H:%M:%S")
        local farmId       = g_currentMission:getFarmId()
        local savegameName = FarmMonitor.savegameName
        local savegameId   = FarmMonitor.savegameId

        FarmMonitor:writeJSON(FarmMonitor.paths.silos, FarmMonitor.obj(
            "timestamp", ts, "farmId", farmId, "savegame", savegameName, "savegameId", savegameId,
            "silos",     FarmMonitor:collectSilos()
        ))
        local productionsMeta = FarmMonitor:collectProductionsMeta()
        FarmMonitor:writeJSON(FarmMonitor.paths.productions, FarmMonitor.obj(
            "timestamp",   ts, "farmId", farmId, "savegame", savegameName, "savegameId", savegameId,
            "productions", FarmMonitor:collectProductions(),
            "timeAdjustment",   productionsMeta.timeAdjustment,
            "directSellFactor", productionsMeta.directSellFactor,
            "buyingStations",   productionsMeta.buyingStations
        ))
        FarmMonitor:writeJSON(FarmMonitor.paths.husbandries, FarmMonitor.obj(
            "timestamp",   ts, "farmId", farmId, "savegame", savegameName, "savegameId", savegameId,
            "husbandries", FarmMonitor:collectHusbandries()
        ))
        -- Own pcall: a failure here must not stop the goods export below.
        local farmOk, farmErr = pcall(function()
            FarmMonitor:writeJSON(FarmMonitor.paths.farm, FarmMonitor.obj(
                "timestamp", ts, "farmId", farmId, "savegame", savegameName, "savegameId", savegameId,
                "farm",      FarmMonitor:collectFarm(farmId),
                "gameTime",  FarmMonitor:collectGameTime()
            ))
        end)
        if not farmOk then
            print("[FarmMonitor] ERROR during farm export: " .. tostring(farmErr))
        end
        local missionsOk, missionsErr = pcall(function()
            FarmMonitor:writeJSON(FarmMonitor.paths.missions, FarmMonitor:collectMissions())
        end)
        if not missionsOk then
            print("[FarmMonitor] ERROR during missions export: " .. tostring(missionsErr))
        end
        FarmMonitor:writeJSON(FarmMonitor.paths.goods, FarmMonitor.obj(
            "timestamp", ts, "farmId", farmId, "savegame", savegameName, "savegameId", savegameId,
            "hasPSC",    g_modIsLoaded["FS25_ProductionStorageControl"] and true or false,
            "goods",     FarmMonitor:collectGoods()
        ))
        FarmMonitor:exportPlaces()
    end)

    if not ok then
        print("[FarmMonitor] ERROR during collect: " .. tostring(err))
    end
end

-- ---------------------------------------------------------------------------
-- Farm finances and in-game calendar (written with the main export, every 10 s)
-- ---------------------------------------------------------------------------

function FarmMonitor:collectFarm(farmId)
    local farm = g_farmManager ~= nil and g_farmManager:getFarmById(farmId) or nil
    if farm == nil then
        return nil
    end
    return FarmMonitor.obj(
        "name",    farm.name,
        "money",   farm.money,
        "loan",    farm.loan,
        "loanMax", farm.loanMax
    )
end

-- Raw calendar values. "period" is the game's month index: in the northern
-- hemisphere period 1 is March, so month = (period + 1) % 12 + 1.
function FarmMonitor:collectGameTime()
    local env = g_currentMission.environment
    local missionInfo = g_currentMission.missionInfo
    return FarmMonitor.obj(
        "year",          env.currentYear,
        "period",        env.currentPeriod,
        "dayInPeriod",   env.currentDayInPeriod,
        "daysPerPeriod", env.daysPerPeriod,
        "monotonicDay",  env.currentMonotonicDay,
        "season",        env.currentSeason,
        "hour",          env.currentHour,
        "minute",        env.currentMinute,
        "timeScale",     missionInfo ~= nil and missionInfo.timeScale or nil
    )
end

-- ---------------------------------------------------------------------------
-- Weather export (every 30 s)
-- ---------------------------------------------------------------------------

function FarmMonitor:collectAndSaveWeather()
    local ok, err = pcall(function()
        local env      = g_currentMission.environment
        local weather  = env.weather
        local forecast = weather.forecast
        local ts       = getDate("%Y-%m-%dT%H:%M:%S")

        local function weatherTypeName(idx)
            if idx == WeatherType.SUN            then return "SUN"
            elseif idx == WeatherType.RAIN       then return "RAIN"
            elseif idx == WeatherType.CLOUDY     then return "CLOUDY"
            elseif idx == WeatherType.SNOW       then return "SNOW"
            elseif idx == WeatherType.TWISTER    then return "TWISTER"
            elseif idx == WeatherType.THUNDER    then return "THUNDER"
            elseif idx == WeatherType.PARTIALLY_CLOUDY then return "PARTIALLY_CLOUDY"
            elseif idx == WeatherType.HAIL       then return "HAIL"
            end
            return "UNKNOWN"
        end

        local cur = forecast:getCurrentWeather()

        -- stündliche Vorhersage (nächste 6 Stunden)
        local hourly = {}
        for i = 0, 5 do
            local h = forecast:getHourlyForecast(i)
            if h ~= nil then
                local timeH = math.floor(h.time / 3600000)
                local timeM = math.floor((h.time % 3600000) / 60000)
                table.insert(hourly, FarmMonitor.obj(
                    "type",        weatherTypeName(h.forecastType),
                    "temperature", math.floor(h.temperature + 0.5),
                    "windSpeed",   math.floor(h.windSpeed * 3.6 + 0.5),
                    "windDir",     math.floor(h.windDirection + 0.5),
                    "time",        string.format("%02d:%02d", timeH, timeM)
                ))
            end
        end

        -- tagesweise Vorhersage (nächste 7 Tage)
        local daily = {}
        for i = 1, 7 do
            local d = forecast:getDailyForecast(i)
            if d ~= nil then
                local dayInPeriod = env.getDayInPeriodFromDay ~= nil and env:getDayInPeriodFromDay(d.day) or d.day
                local period      = env.getPeriodFromDay ~= nil and env:getPeriodFromDay(d.day) or nil
                local label = nil
                if period ~= nil and dayInPeriod ~= nil and g_i18n and g_i18n.formatDayInPeriod ~= nil then
                    local ok, result = pcall(function() return g_i18n:formatDayInPeriod(dayInPeriod, period, false) end)
                    if ok then label = result end
                end
                table.insert(daily, FarmMonitor.obj(
                    "type",     weatherTypeName(d.forecastType),
                    "high",     math.floor(d.highTemperature + 0.5),
                    "low",      math.floor(d.lowTemperature + 0.5),
                    "windSpeed",math.floor(d.windSpeed * 3.6 + 0.5),
                    "windDir",  math.floor(d.windDirection + 0.5),
                    "day",      d.day,
                    "dayInPeriod", dayInPeriod,
                    "period",   period,
                    "label",    label
                ))
            end
        end

        -- Windrichtung als Kompass-String
        local windDeg = math.floor(cur.windDirection + 0.5)
        local dirs = {"N","NO","O","SO","S","SW","W","NW"}
        local windCardinal = dirs[math.floor((windDeg % 360) / 45 + 1.5) % 8 + 1]

        FarmMonitor:writeJSON(FarmMonitor.paths.weather, FarmMonitor.obj(
            "timestamp", ts,
            "current", FarmMonitor.obj(
                "type",        weatherTypeName(cur.forecastType),
                "temperature", math.floor(cur.temperature + 0.5),
                "windSpeed",   math.floor(cur.windSpeed * 3.6 + 0.5),
                "windDir",     windDeg,
                "windCardinal",windCardinal,
                "isRaining",   weather:getIsRaining(),
                "rainScale",   math.floor(weather:getRainFallScale() * 100 + 0.5),
                "groundWet",   math.floor(weather:getGroundWetness() * 100 + 0.5)
            ),
            "hourly", hourly,
            "daily",  daily,
            "gameTime", FarmMonitor.obj(
                "hour",   env.currentHour,
                "minute", env.currentMinute,
                "isDay",  env.isSunOn,
                "period", env.currentPeriod,
                "dayInPeriod", env.currentDayInPeriod
            )
        ))
    end)

    if not ok then
        print("[FarmMonitor] ERROR during weather export: " .. tostring(err))
    end
end

-- ---------------------------------------------------------------------------
-- Vehicle category registry  (written once; retries until shop is ready)
-- Returns true on success, false if shop not yet available
-- ---------------------------------------------------------------------------

function FarmMonitor:exportVehicleCategories()
    local ok, result = pcall(function()
        local shopMenu = g_gui and g_gui.screenControllers and g_gui.screenControllers[ShopMenu]
        if shopMenu == nil then return false end
        local vehiclePage = shopMenu.pageShopVehicles
        if vehiclePage == nil then return false end

        -- Sections (VEHICLES, EQUIPMENT, …)
        local sections = FarmMonitor.arr()
        if vehiclePage.categoryTypes then
            for _, detail in pairs(vehiclePage.categoryTypes) do
                if detail.name and detail.name ~= "OBJECTS" then
                    table.insert(sections, FarmMonitor.obj(
                        "id",    detail.name,
                        "title", detail.title or detail.name
                    ))
                end
            end
        end

        -- Categories per section (tractors, combines, trailers, …)
        local categories = FarmMonitor.arr()
        if vehiclePage.categories then
            for sectionId, entries in pairs(vehiclePage.categories) do
                if sectionId ~= "OBJECTS" then
                    for _, cat in pairs(entries) do
                        if cat.id then
                            table.insert(categories, FarmMonitor.obj(
                                "id",        cat.id,
                                "section",   sectionId,
                                "label",     cat.label or cat.id,
                                "sortValue", cat.sortValue or 0
                            ))
                        end
                    end
                end
            end
        end

        if #categories == 0 then return false end

        FarmMonitor:writeJSON(FarmMonitor.paths.vehicleCategories, FarmMonitor.obj(
            "savegameId", FarmMonitor.savegameId,
            "sections",   sections,
            "categories", categories
        ))
        print("[FarmMonitor] vehicleCategories.json written (" .. #categories .. " categories)")
        return true
    end)

    if not ok then
        -- pcall error (ShopMenu not yet loaded) — retry next tick silently
        return false
    end
    return result == true
end

-- ---------------------------------------------------------------------------
-- Mod info  (written once per session)
-- ---------------------------------------------------------------------------

function FarmMonitor:exportModInfo()
    local ok, err = pcall(function()
        local version = ""
        local mod = g_modManager:getModByName(modName)
        if mod ~= nil then version = mod.version or "" end

        local lang = (g_languageSuffix and #g_languageSuffix > 1) and g_languageSuffix:sub(2) or "en"

        local useMiles      = g_gameSettings ~= nil and g_gameSettings:getValue(GameSettings.SETTING.USE_MILES)      or false
        local useFahrenheit = g_gameSettings ~= nil and g_gameSettings:getValue(GameSettings.SETTING.USE_FAHRENHEIT) or false
        local useAcre       = g_gameSettings ~= nil and g_gameSettings:getValue(GameSettings.SETTING.USE_ACRE)       or false
        local moneyUnit     = g_gameSettings ~= nil and g_gameSettings:getValue(GameSettings.SETTING.MONEY_UNIT)     or 0
        local moneySymbols  = {"€", "$", "£"}
        local moneyCodes    = {"EUR", "USD", "GBP"}
        local moneyIdx      = (moneyUnit or 1)

        FarmMonitor:writeJSON(FarmMonitor.paths.modInfo, FarmMonitor.obj(
            "modName",  modName,
            "version",  version,
            "language", lang,
            "units", FarmMonitor.obj(
                "speed",        useMiles and "mph"        or "km/h",
                "distance",     useMiles and "miles"      or "km",
                "area",         useAcre  and "acres"      or "ha",
                "temperature",  useFahrenheit and "°F"   or "°C",
                "currency",     moneyCodes[moneyIdx]      or "EUR",
                "currencySymbol", moneySymbols[moneyIdx]  or "€"
            ),
            "detectedMods", FarmMonitor.obj(
                "autoDrive",        g_modIsLoaded["FS25_AutoDrive"]                == true,
                "courseplay",       g_modIsLoaded["FS25_Courseplay"]               == true,
                "psc",              g_modIsLoaded["FS25_ProductionStorageControl"] == true,
                "enhancedVehicle",  g_modIsLoaded["FS25_EnhancedVehicle"]          == true,
                "vehicleInspector", g_modIsLoaded["FS25_VehicleInspector"]         == true,
                "precisionFarming", g_modIsLoaded["FS25_precisionFarming"]         == true
            )
        ))
        print("[FarmMonitor] modInfo.json written (version=" .. version .. ", lang=" .. lang .. ")")
    end)
    if not ok then
        print("[FarmMonitor] ERROR writing modInfo.json: " .. tostring(err))
    end
end

-- ---------------------------------------------------------------------------
-- FillType registry  (written once on first update)
-- ---------------------------------------------------------------------------

function FarmMonitor:exportFillTypes()
    local ok, err = pcall(function()
        local entries = {}
        local fillTypes = g_fillTypeManager.fillTypes
        if fillTypes == nil then return end

        for _, ft in ipairs(fillTypes) do
            if ft ~= nil and ft.name ~= nil then
                table.insert(entries, FarmMonitor.obj(
                    "name",               ft.name,
                    "title",              ft.title or ft.name,
                    "hudOverlayFilename", ft.hudOverlayFilename or ""
                ))
            end
        end

        table.sort(entries, function(a, b) return a.name < b.name end)

        FarmMonitor:writeJSON(FarmMonitor.paths.fillTypes, FarmMonitor.obj(
            "savegameId", FarmMonitor.savegameId,
            "fillTypes",  entries
        ))
        print("[FarmMonitor] fillTypes.json written (" .. #entries .. " entries)")
    end)

    if not ok then
        print("[FarmMonitor] ERROR writing fillTypes.json: " .. tostring(err))
    end
end

-- ---------------------------------------------------------------------------
-- Fruit type growth stage registry  (written once per session)
-- ---------------------------------------------------------------------------

-- Name of the field type a fruit can only be sown on ("" for none):
-- FruitTypeDesc.seedRequiredFieldType, FieldType.RICE for rice and long grain
-- rice (seeding requiredFieldType="RICE" in their foliage XML). The sowing
-- machine refuses to sow such a fruit elsewhere (SowingMachine.lua,
-- processSowingMachineArea: getFieldTypeAtWorldPos ~= seedRequiredFieldType).
function FarmMonitor.requiredFieldTypeName(ft)
    local req = ft and ft.seedRequiredFieldType
    if req == nil then return "" end
    for name, value in pairs(FieldType or {}) do
        if value == req and type(name) == "string" then return name end
    end
    return tostring(req)
end

-- [from, to] pairs of a state map, sorted by state.
local function statePairs(map)
    local out = FarmMonitor.arr()
    local keys = {}
    for k, _ in pairs(map or {}) do if type(k) == "number" then table.insert(keys, k) end end
    table.sort(keys)
    for _, k in ipairs(keys) do table.insert(out, FarmMonitor.arr({ k, map[k] })) end
    return out
end

-- Sowing periods, seasonal growth and harvest transitions of a fruit type
-- (nil each when the game does not give them): the strategy module times
-- its crops with them.
function FarmMonitor.fruitGrowthExport(ft, growthMode)
    local plantable, updates, harvest = nil, nil, nil
    if ft.getIsPlantableInPeriod ~= nil and growthMode ~= nil then
        local list = FarmMonitor.arr()
        local ok = pcall(function()
            for p = 1, 12 do
                if ft:getIsPlantableInPeriod(growthMode, p) then table.insert(list, p) end
            end
        end)
        if ok then plantable = list end
    end
    if ft.getSeasonalGrowthData ~= nil then
        local ok, data = pcall(ft.getSeasonalGrowthData, ft)
        if ok and type(data) == "table" and type(data.periods) == "table" then
            updates = FarmMonitor.arr()
            for p = 1, 12 do
                local info = data.periods[p]
                table.insert(updates, statePairs(info and info.growthMapping))
            end
        end
    end
    if type(ft.harvestTransitions) == "table" then harvest = statePairs(ft.harvestTransitions) end
    return plantable, updates, harvest
end

function FarmMonitor:exportFruitTypes()
    local ok, err = pcall(function()
        local entries = {}
        local fruitTypes = g_fruitTypeManager and g_fruitTypeManager.fruitTypes
        if fruitTypes == nil then return end
        local mi = g_currentMission and g_currentMission.missionInfo
        local growthMode = mi and mi.growthMode

        for _, ft in ipairs(fruitTypes) do
            if ft ~= nil and ft.name ~= nil then
                -- Collect all named growth stages from growthStateToName
                local stages = {}
                if ft.growthStateToName then
                    for stageIndex, stageName in pairs(ft.growthStateToName) do
                        table.insert(stages, FarmMonitor.obj(
                            "index", stageIndex,
                            "name",  stageName
                        ))
                    end
                    table.sort(stages, function(a, b) return a.index < b.index end)
                end

                -- Find max cut stage across all cutStates entries
                local maxCutStage = ft.cutState or 0
                if ft.cutStates then
                    for k, _ in pairs(ft.cutStates) do
                        if k > maxCutStage then maxCutStage = k end
                    end
                end

                local plantable, updates, harvest = FarmMonitor.fruitGrowthExport(ft, growthMode)
                table.insert(entries, FarmMonitor.obj(
                    "name",              ft.name,
                    "title",             (ft.fillType and ft.fillType.title) or ft.name,
                    "numGrowthStates",   ft.numGrowthStates or 0,
                    "minHarvest",        ft.minHarvestingGrowthState or 0,
                    "maxHarvest",        ft.maxHarvestingGrowthState or 0,
                    "witheredState",     ft.witheredState or -1,
                    "cutState",          ft.cutState or -1,
                    "maxCutStage",       maxCutStage,
                    "minForage",         ft.minForageGrowthState or -1,
                    "maxForage",         ft.maxForageGrowthState or -1,
                    "literPerSqm",       ft.literPerSqm or 0,
                    "seedUsagePerSqm",   ft.seedUsagePerSqm or 0,
                    "allowsSeeding",     ft.allowsSeeding == true,
                    "requiredFieldType", FarmMonitor.requiredFieldTypeName(ft),
                    "plantablePeriods",  plantable,
                    "growthUpdates",     updates,
                    "harvestTransitions", harvest,
                    "stages",            stages
                ))
            end
        end

        table.sort(entries, function(a, b) return a.name < b.name end)

        FarmMonitor:writeJSON(FarmMonitor.paths.fruitTypes, FarmMonitor.obj(
            "savegameId", FarmMonitor.savegameId,
            "growthMode", growthMode,
            "seasonal",   GrowthMode ~= nil and growthMode ~= nil and growthMode == GrowthMode.SEASONAL,
            "fruitTypes", entries
        ))
        print("[FarmMonitor] fruitTypes.json written (" .. #entries .. " fruit types)")
    end)

    if not ok then
        print("[FarmMonitor] ERROR writing fruitTypes.json: " .. tostring(err))
    end
end

-- ---------------------------------------------------------------------------
-- Animal food registry  (written once on first update)
-- ---------------------------------------------------------------------------

function FarmMonitor:exportAnimalFood()
    local ok, err = pcall(function()
        local animalFoodSystem = g_currentMission and g_currentMission.animalFoodSystem
        if animalFoodSystem == nil then return end

        local result = {}

        for _, animalType in ipairs(g_currentMission.animalSystem.types or {}) do
            if animalType ~= nil and animalType.name ~= nil then
                local animalFood = animalFoodSystem:getAnimalFood(animalType.typeIndex)
                if animalFood ~= nil and animalFood.groups ~= nil then
                    local consumptionType = "SERIAL"
                    if animalFood.consumptionType == AnimalFoodSystem.FOOD_CONSUME_TYPE_PARALLEL then
                        consumptionType = "PARALLEL"
                    end
                    local groups = {}
                    for _, group in ipairs(animalFood.groups) do
                        local fillTypeNames = {}
                        for _, ftIndex in ipairs(group.fillTypes or {}) do
                            local name = g_fillTypeManager:getFillTypeNameByIndex(ftIndex)
                            if name ~= nil then
                                table.insert(fillTypeNames, name)
                            end
                        end
                        table.insert(groups, FarmMonitor.obj(
                            "title",           group.title or "",
                            "productionWeight", group.productionWeight or 0,
                            "eatWeight",        group.eatWeight or 0,
                            "fillTypes",        fillTypeNames
                        ))
                    end
                    result[animalType.name] = FarmMonitor.obj(
                        "consumptionType", consumptionType,
                        "groups",          groups
                    )
                end
            end
        end

        FarmMonitor:writeJSON(FarmMonitor.paths.animalFood, FarmMonitor.obj(
            "savegameId", FarmMonitor.savegameId,
            "animalFood", result
        ))
        print("[FarmMonitor] animalFood.json written")
    end)

    if not ok then
        print("[FarmMonitor] ERROR writing animalFood.json: " .. tostring(err))
    end
end

-- ---------------------------------------------------------------------------
-- AutoDrive markers  (written once per session, if mod is loaded)
-- ---------------------------------------------------------------------------

function FarmMonitor:exportAutoDriveMarkers()
    if not (g_modIsLoaded and g_modIsLoaded["FS25_AutoDrive"]) then return end

    -- Fahrzeug mit AutoDrive-Modul auf unserer Farm finden
    local sm = nil
    local farmId = g_currentMission:getFarmId()
    for _, v in pairs(g_currentMission.vehicleSystem.vehicles) do
        if v.ownerFarmId == farmId and v.ad ~= nil and v.ad.stateModule ~= nil then
            sm = v.ad.stateModule
            break
        end
    end
    if sm == nil then return end  -- kein AD-Fahrzeug → nächster Versuch in 60s

    local ok, err = pcall(function()
        local savedMarker = sm.firstMarker
        local lastMaxId   = FarmMonitor.autoDriveLastMaxId or 0
        local startId     = lastMaxId + 1

        -- Inkrementeller Schnelltest: gibt es eine neue ID nach dem letzten bekannten Maximum?
        if lastMaxId > 0 then
            sm:setFirstMarker(startId)
            local probe = sm.firstMarker
            sm.firstMarker = savedMarker
            if probe == nil or probe.isADDebug == true then
                return  -- keine neuen Marker → nichts zu tun
            end
        end

        -- Vollscan ab startId (beim ersten Mal ab 1, danach ab lastMaxId+1)
        local newMarkers  = {}
        local groupSet    = {}
        local emptyStreak = 0
        local highestId   = lastMaxId

        -- Bestehende Gruppen aus Cache übernehmen (für inkrementellen Lauf)
        if lastMaxId > 0 and FarmMonitor.autoDriveMarkerCache then
            for _, m in ipairs(FarmMonitor.autoDriveMarkerCache) do
                if m.group then groupSet[m.group] = true end
            end
        end

        for id = startId, 5000 do
            sm:setFirstMarker(id)
            local m = sm.firstMarker
            if m ~= nil and m.isADDebug ~= true then
                local group = m.group or "All"
                groupSet[group] = true
                table.insert(newMarkers, { id = m.markerIndex, name = m.name, group = group })
                highestId   = math.max(highestId, id)
                emptyStreak = 0
            else
                emptyStreak = emptyStreak + 1
                if emptyStreak >= 200 then break end
            end
        end

        -- Originalmarker wiederherstellen (direkt — dirty flag batched, nur finaler Zustand wird gesynct)
        sm.firstMarker = savedMarker

        if #newMarkers == 0 then return end  -- nichts gefunden (erster Lauf, noch keine Marker)

        -- Neue Marker an Cache anhängen
        local allMarkers = FarmMonitor.autoDriveMarkerCache or {}
        for _, m in ipairs(newMarkers) do
            table.insert(allMarkers, m)
        end
        FarmMonitor.autoDriveLastMaxId    = highestId
        FarmMonitor.autoDriveMarkerCache  = allMarkers

        -- Gruppen sortieren
        local groups = FarmMonitor.arr()
        for groupName, _ in pairs(groupSet) do
            table.insert(groups, groupName)
        end
        table.sort(groups)

        -- JSON-Array aufbauen
        local markerArr = FarmMonitor.arr()
        for _, m in ipairs(allMarkers) do
            table.insert(markerArr, FarmMonitor.obj("id", m.id, "name", m.name, "group", m.group))
        end

        FarmMonitor:writeJSON(FarmMonitor.paths.autoDriveMarkers, FarmMonitor.obj(
            "savegameId", FarmMonitor.savegameId,
            "markers",    markerArr,
            "groups",     groups
        ))
        print("[FarmMonitor] autoDriveMarkers.json written (" .. #allMarkers .. " total, +" .. #newMarkers .. " neu)")
    end)

    if not ok then
        print("[FarmMonitor] autoDriveMarkers: pcall error: " .. tostring(err))
    end
end

-- ---------------------------------------------------------------------------
-- Map metadata  (written once per session)
-- ---------------------------------------------------------------------------

function FarmMonitor:exportMapMeta()
    local ok, err = pcall(function()
        local mission     = g_currentMission
        local missionInfo = mission and mission.missionInfo
        if missionInfo == nil then return end

        local terrainSize = mission.terrainSize or 2048

        local mapName = ""
        local overviewDdsPath = ""
        if missionInfo.baseDirectory ~= nil then
            overviewDdsPath = missionInfo.baseDirectory .. "overview.dds"
        end
        if g_mapManager ~= nil and missionInfo.mapId ~= nil then
            local mapEntry = g_mapManager:getMapById(missionInfo.mapId)
            if mapEntry ~= nil then
                mapName = mapEntry.title or ""
                local cfgFile = mapEntry.configFilename or mapEntry.xmlFilename or mapEntry.filename or mapEntry.mapXMLFilename
                if cfgFile ~= nil and missionInfo.baseDirectory ~= nil then
                    local mapXMLPath = missionInfo.baseDirectory .. cfgFile
                    local xmlId = loadXMLFile("FarmMonitor_mapMeta", mapXMLPath)
                    if xmlId ~= nil and xmlId ~= 0 then
                        local imgFilename = getXMLString(xmlId, "map#imageFilename")
                        if imgFilename ~= nil and imgFilename ~= "" then
                            local resolved = Utils.getFilename(imgFilename, missionInfo.baseDirectory)
                            if resolved ~= nil and resolved ~= "" then
                                overviewDdsPath = resolved:gsub("%.png$", ".dds"):gsub("%.PNG$", ".dds")
                            end
                        end
                        delete(xmlId)
                    end
                end
            end
        end

        FarmMonitor:writeJSON(FarmMonitor.paths.mapMeta, FarmMonitor.obj(
            "savegameId",      FarmMonitor.savegameId,
            "terrainSize",     terrainSize,
            "mapName",         mapName,
            "overviewDdsPath", overviewDdsPath,
            "savegameDir",     missionInfo.savegameDirectory or ""
        ))
        print("[FarmMonitor] mapMeta.json written")
    end)
    if not ok then
        print("[FarmMonitor] ERROR writing mapMeta.json: " .. tostring(err))
    end
end

-- ---------------------------------------------------------------------------
-- Hotspots  (written once per session)
-- ---------------------------------------------------------------------------

function FarmMonitor:placeableType(placeable)
    if placeable.spec_sellingStation  ~= nil then return "SELLING_STATION"  end
    if placeable.spec_productionPoint ~= nil then return "PRODUCTION_POINT" end
    if placeable.spec_shopConfiguration ~= nil then return "SHOP"           end
    if placeable.spec_fuelStation     ~= nil then return "FUEL"             end
    if placeable.spec_beehivePalletSpawner ~= nil then return "BEE"         end
    if placeable.spec_husbandry       ~= nil then
        return FarmMonitor:getAnimalType(placeable)
    end
    return "MISC"
end

function FarmMonitor:hotspotWorldPosition(hotspot)
    local x, z = hotspot.worldX, hotspot.worldZ
    if (x == nil or z == nil) and hotspot.getWorldPosition ~= nil then
        local ok, wx, _, wz = pcall(hotspot.getWorldPosition, hotspot)
        if ok then x, z = wx, wz end
    end
    return x, z
end

-- The game's own name of a hotspot's type (PlaceableHotspot.TYPE: UNLOADING,
-- LOADING, FUEL, SHOP, TRAIN…) and of its map category (MapHotspot.CATEGORY_*),
-- so the dashboard draws the families of the in-game map. nil when unknown.
function FarmMonitor:hotspotTypeName(hotspot)
    local t = hotspot.placeableType
    if t == nil and hotspot.getPlaceableType ~= nil then
        local ok, v = pcall(hotspot.getPlaceableType, hotspot)
        if ok then t = v end
    end
    if t == nil or PlaceableHotspot == nil or type(PlaceableHotspot.TYPE) ~= "table" then return nil end
    for name, v in pairs(PlaceableHotspot.TYPE) do
        if v == t then return name end
    end
    return nil
end

function FarmMonitor:hotspotCategoryName(hotspot)
    if hotspot.getCategory == nil or MapHotspot == nil then return nil end
    local ok, c = pcall(hotspot.getCategory, hotspot)
    if not ok or c == nil then return nil end
    for k, v in pairs(MapHotspot) do
        if type(k) == "string" and k:sub(1, 9) == "CATEGORY_" and v == c then return k:sub(10) end
    end
    return nil
end

-- Map categories of places; vehicles, players, fields, missions and tours move
-- or have their own layers.
local PLACE_CATEGORIES = { UNLOADING = true, LOADING = true, PRODUCTION = true, SHOP = true, OTHER = true, ANIMAL = true }

function FarmMonitor:hotspotRecord(hotspot, name, uniqueId, pType)
    local x, z = FarmMonitor:hotspotWorldPosition(hotspot)
    if x == nil or z == nil then return nil end
    return FarmMonitor.obj(
        "name",        name,
        "uniqueId",    uniqueId,
        "type",        pType,
        "hotspotType", FarmMonitor:hotspotTypeName(hotspot),
        "category",    FarmMonitor:hotspotCategoryName(hotspot),
        "x",           MathUtil.round(x * 10) / 10,
        "z",           MathUtil.round(z * 10) / 10
    )
end

-- Every place hotspot: the placeables' ones, then those of the in-game map
-- that no placeable holds.
function FarmMonitor:collectHotspots()
    local result = FarmMonitor.arr()
    local seen = {}
    for _, placeable in pairs(g_currentMission.placeableSystem.placeables) do
        if placeable.spec_hotspots ~= nil and placeable.spec_hotspots.mapHotspots ~= nil then
            local pType = FarmMonitor:placeableType(placeable)
            for _, hotspot in pairs(placeable.spec_hotspots.mapHotspots) do
                seen[hotspot] = true
                local rec = FarmMonitor:hotspotRecord(hotspot, FarmMonitor:placeableName(placeable),
                    placeable.uniqueId ~= nil and tostring(placeable.uniqueId) or nil, pType)
                if rec ~= nil then table.insert(result, rec) end
            end
        end
    end
    local hud = g_currentMission.hud
    local map
    if hud ~= nil then
        if hud.getIngameMap ~= nil then
            local ok, m = pcall(hud.getIngameMap, hud)
            if ok then map = m end
        end
        map = map or hud.ingameMap
    end
    if map ~= nil and type(map.hotspots) == "table" then
        for _, hotspot in pairs(map.hotspots) do
            if not seen[hotspot] and PLACE_CATEGORIES[FarmMonitor:hotspotCategoryName(hotspot) or ""] then
                seen[hotspot] = true
                local name
                if hotspot.getName ~= nil then
                    local ok, n = pcall(hotspot.getName, hotspot)
                    if ok then name = n end
                end
                local rec = FarmMonitor:hotspotRecord(hotspot, name or "?", nil, "MISC")
                if rec ~= nil then table.insert(result, rec) end
            end
        end
    end
    return result
end

function FarmMonitor:exportHotspots()
    local ok, err = pcall(function()
        local result = FarmMonitor:collectHotspots()
        FarmMonitor:writeJSON(FarmMonitor.paths.hotspots, FarmMonitor.obj(
            "savegameId", FarmMonitor.savegameId,
            "hotspots",   result
        ))
        print("[FarmMonitor] hotspots.json written (" .. #result .. " entries)")
    end)
    if not ok then
        print("[FarmMonitor] ERROR writing hotspots.json: " .. tostring(err))
    end
end

-- ---------------------------------------------------------------------------
-- Building footprints  (spec: docs/specs/2026-11-28-map-buildings-design.md)
-- ---------------------------------------------------------------------------

local function r1(v) return MathUtil.round(v * 10) / 10 end

-- Corners of a start/width/height area: start, start+width,
-- start+width+height, start+height (width and height are world points).
function FarmMonitor.quadFromStartWidthHeight(sx, sz, wx, wz, hx, hz)
    return { r1(sx), r1(sz), r1(wx), r1(wz), r1(wx + hx - sx), r1(wz + hz - sz), r1(hx), r1(hz) }
end

local function startWidthHeightQuads(areas, out, seen)
    for _, area in ipairs(areas or {}) do
        if entityExists(area.start) and entityExists(area.width) and entityExists(area.height) then
            local sx, _, sz = getWorldTranslation(area.start)
            local wx, _, wz = getWorldTranslation(area.width)
            local hx, _, hz = getWorldTranslation(area.height)
            local quad = FarmMonitor.quadFromStartWidthHeight(sx, sz, wx, wz, hx, hz)
            local key = table.concat(quad, ",")
            if not seen[key] then
                seen[key] = true
                out[#out + 1] = quad
            end
        end
    end
end

-- Areas given by a start node and an end node expressed in the start node's
-- local space (placement test areas, tip-occlusion areas).
local function startEndQuads(areas, out)
    for _, area in ipairs(areas or {}) do
        if area.startNode == nil and area.endNode == nil and not FarmMonitor.loggedAreaShape then
            FarmMonitor.loggedAreaShape = true
            local keys = {}
            for k in pairs(area) do keys[#keys + 1] = tostring(k) end
            print("[FarmMonitor] buildings: unexpected area fields: " .. table.concat(keys, ", "))
        end
        if entityExists(area.startNode) and entityExists(area.endNode) then
            local ex, _, ez = getTranslation(area.endNode)
            local x1, _, z1 = localToWorld(area.startNode, 0, 0, 0)
            local x2, _, z2 = localToWorld(area.startNode, ex, 0, 0)
            local x3, _, z3 = localToWorld(area.startNode, ex, 0, ez)
            local x4, _, z4 = localToWorld(area.startNode, 0, 0, ez)
            out[#out + 1] = { r1(x1), r1(z1), r1(x2), r1(z2), r1(x3), r1(z3), r1(x4), r1(z4) }
        end
    end
end

-- Footprint of a placeable. The indoor (covered) areas describe the building
-- itself; its clear and level areas are then its yards (material stores,
-- levelled ground). Without indoor areas the footprint is clear and level,
-- else test areas, else tip-occlusion areas.
-- Returns the footprint quads, their source and the yard quads.
function FarmMonitor:placeableAreas(placeable)
    local quads, seen = FarmMonitor.arr(), {}
    local clearLevel, seenCL = FarmMonitor.arr(), {}
    if placeable.spec_clearAreas ~= nil then
        startWidthHeightQuads(placeable.spec_clearAreas.areas, clearLevel, seenCL)
    end
    if placeable.spec_leveling ~= nil then
        startWidthHeightQuads(placeable.spec_leveling.levelAreas, clearLevel, seenCL)
    end
    if placeable.spec_indoorAreas ~= nil then
        startWidthHeightQuads(placeable.spec_indoorAreas.areas, quads, seen)
    end
    if #quads > 0 then return quads, "indoor", clearLevel end
    if #clearLevel > 0 then return clearLevel, "clearLevel", FarmMonitor.arr() end

    if placeable.spec_placement ~= nil then
        startEndQuads(placeable.spec_placement.testAreas, quads)
    end
    if #quads > 0 then return quads, "test", FarmMonitor.arr() end

    if placeable.spec_tipOcclusionAreas ~= nil then
        startEndQuads(placeable.spec_tipOcclusionAreas.areas, quads)
    end
    if #quads > 0 then return quads, "tipOcclusion", FarmMonitor.arr() end
    return quads, "none", FarmMonitor.arr()
end

-- Segments of a Fence object (spec_husbandryFence, spec_newFence and
-- spec_fence all hold one in .fence), as [x1, z1, x2, z2] world lines. The
-- fields are those FenceSegment saves to placeables.xml; a segment without
-- them is skipped and its shape logged once.
function FarmMonitor.fenceSegments(fence)
    local out = FarmMonitor.arr()
    for _, seg in ipairs(fence ~= nil and fence.segments or {}) do
        if seg.startPosX ~= nil and seg.startPosZ ~= nil and seg.endPosX ~= nil and seg.endPosZ ~= nil then
            out[#out + 1] = { r1(seg.startPosX), r1(seg.startPosZ), r1(seg.endPosX), r1(seg.endPosZ) }
        elseif not FarmMonitor.loggedFenceShape then
            FarmMonitor.loggedFenceShape = true
            local keys = {}
            for k in pairs(seg) do keys[#keys + 1] = tostring(k) end
            print("[FarmMonitor] buildings: unexpected fence segment fields: " .. table.concat(keys, ", "))
        end
    end
    return out
end

local function isFence(placeable)
    return placeable.spec_fence ~= nil or placeable.spec_newFence ~= nil
end

-- Pen of an animal husbandry (its own fence), or nil.
local function penSegments(placeable)
    if placeable.spec_husbandryFence == nil then return nil end
    local ok, segments = pcall(FarmMonitor.fenceSegments, placeable.spec_husbandryFence.fence)
    if ok and #segments > 0 then return segments end
    return nil
end

-- Decorative fences: their segments only, apart from the buildings.
function FarmMonitor:collectFences()
    local result = FarmMonitor.arr()
    for _, placeable in pairs(g_currentMission.placeableSystem.placeables) do
        if isFence(placeable) then
            local spec = placeable.spec_newFence or placeable.spec_fence
            local ok, segments = pcall(FarmMonitor.fenceSegments, spec.fence)
            if ok and #segments > 0 then
                result[#result + 1] = FarmMonitor.obj(
                    "uniqueId", tostring(placeable.uniqueId),
                    "farmId",   placeable.getOwnerFarmId and placeable:getOwnerFarmId() or 0,
                    "segments", segments
                )
            end
        end
    end
    table.sort(result, function(a, b) return a.uniqueId < b.uniqueId end)
    return result
end

-- World position of a node, or of its first child placed away from the map
-- origin when the node itself sits at (0,0); nil when none is placed.
function FarmMonitor.placedPosition(rootNode)
    local x, _, z = getWorldTranslation(rootNode)
    if x ~= 0 or z ~= 0 then return x, z end
    for i = 0, getNumOfChildren(rootNode) - 1 do
        local cx, _, cz = getWorldTranslation(getChildAt(rootNode, i))
        if cx ~= 0 or cz ~= 0 then return cx, cz end
    end
    return nil, nil
end

function FarmMonitor:collectBuildings()
    local result = FarmMonitor.arr()
    for _, placeable in pairs(g_currentMission.placeableSystem.placeables) do
        -- Fences are no buildings: FS25 has both PlaceableFence and
        -- PlaceableNewFence (spec_newFence), the latter used by placed fences.
        if not isFence(placeable) then
            local ok, areas, source, yards = pcall(FarmMonitor.placeableAreas, FarmMonitor, placeable)
            if not ok then areas, source, yards = FarmMonitor.arr(), "none", FarmMonitor.arr() end

            local x, z
            if source == "none" and placeable.spec_hotspots ~= nil then
                for _, hotspot in pairs(placeable.spec_hotspots.mapHotspots or {}) do
                    x, z = FarmMonitor:hotspotWorldPosition(hotspot)
                    if x ~= nil then break end
                end
            end
            if x == nil and placeable.rootNode ~= nil then
                x, z = FarmMonitor.placedPosition(placeable.rootNode)
            end

            -- A building with neither area nor position is left out rather
            -- than drawn at the map origin.
            if #areas > 0 or x ~= nil then
            result[#result + 1] = FarmMonitor.obj(
                "uniqueId",  tostring(placeable.uniqueId),
                "name",      FarmMonitor:placeableName(placeable),
                "type",      FarmMonitor:placeableType(placeable),
                "farmId",    placeable.getOwnerFarmId and placeable:getOwnerFarmId() or 0,
                "preplaced", placeable.isPreplaced == true,
                "source",    source,
                "x",         x and r1(x) or nil,
                "z",         z and r1(z) or nil,
                "areas",     areas,
                "yards",     yards,
                "fence",     penSegments(placeable)
            )
            end
        end
    end
    table.sort(result, function(a, b) return a.uniqueId < b.uniqueId end)
    return result
end

-- Writes buildings.json when the set of placeables differs from the last
-- export (first call of the session, building placed or sold).
function FarmMonitor:exportBuildingsIfChanged()
    local ids = {}
    for _, placeable in pairs(g_currentMission.placeableSystem.placeables) do
        ids[#ids + 1] = tostring(placeable.uniqueId)
    end
    table.sort(ids)
    local signature = table.concat(ids, "|")
    if signature == FarmMonitor.buildingsSignature then return end
    FarmMonitor.buildingsSignature = signature

    local ok, err = pcall(function()
        local buildings = FarmMonitor:collectBuildings()
        FarmMonitor:writeJSON(FarmMonitor.paths.buildings, FarmMonitor.obj(
            "savegameId",   FarmMonitor.savegameId,
            "playerFarmId", g_currentMission:getFarmId(),
            "buildings",    buildings,
            "fences",       FarmMonitor:collectFences()
        ))
        print("[FarmMonitor] buildings.json written (" .. #buildings .. " entries)")
    end)
    if not ok then
        print("[FarmMonitor] ERROR writing buildings.json: " .. tostring(err))
    end
end

-- ---------------------------------------------------------------------------
-- Savegame name  (read once, cached in FarmMonitor.savegameName)
-- ---------------------------------------------------------------------------

function FarmMonitor:readSavegameInfo()
    local missionInfo = g_currentMission and g_currentMission.missionInfo
    if missionInfo == nil or missionInfo.savegameDirectory == nil then return nil, nil end
    local xmlPath = missionInfo.savegameDirectory .. "/careerSavegame.xml"
    local name, savegameId = nil, nil
    local ok, err = pcall(function()
        local xmlFile = XMLFile.load("FarmMonitor_savegame", xmlPath)
        if xmlFile ~= nil then
            name = xmlFile:getString("careerSavegame.settings.savegameName")
            local mapId       = missionInfo.mapId or xmlFile:getString("careerSavegame.settings.mapId") or "unknown"
            local creationDate = xmlFile:getString("careerSavegame.settings.creationDate") or "unknown"
            savegameId = mapId .. "_" .. creationDate
            xmlFile:delete()
        end
    end)
    if not ok then
        print("[FarmMonitor] WARNING: Could not read savegame info: " .. tostring(err))
    end
    return name, savegameId
end

-- ---------------------------------------------------------------------------
-- Vehicles & Players
-- ---------------------------------------------------------------------------

function FarmMonitor:collectVehicles()
    local result = FarmMonitor.arr()
    local farmId = g_currentMission:getFarmId()

    -- Raw hotspot type numbers from FS25 (vehicle subclasses)
    local hotspotTypeNames = {}
    if MapHotspot then
        for k, v in pairs(MapHotspot) do
            if type(k) == "string" and type(v) == "number" then
                hotspotTypeNames[v] = k
            end
        end
    end

    -- Store shop category (lowercased) — reliable for trucks/cars, which the
    -- mapHotspotType classification misses (FS25 gives them no TRUCK hotspot, so
    -- they fall through to the TRACTOR default).
    local function storeCategory(v)
        if g_storeManager == nil then return nil end
        local xml = (v.xmlFile and v.xmlFile.filename) or v.configFileName
        if xml == nil then return nil end
        local ok, si = pcall(g_storeManager.getItemByXMLFilename, g_storeManager, xml)
        if ok and si ~= nil and si.categoryName ~= nil then
            return string.lower(si.categoryName)
        end
        return nil
    end

    -- Store-category → coarse vehicle type. Far more reliable than mapHotspotType,
    -- which mis-types many trailers as HARVESTER and several tools as TRAILER.
    -- Cargo-carrying trailers (towed, not self-propelled, haul/dump/transport goods):
    local trailerCategories = {
        trailers = true, tippers = true, tipper = true,
        lowloaders = true, lowdumper = true, lowdumpers = true,
        augerwagons = true, loaderwagons = true,
        baleloaders = true, baletransport = true,
        trailerschangingsystem = true, hooklifttrailers = true,
        slurrytanks = true, watertrailers = true,
        manuretransport = true, manurespreaders = true,
        semitrailers = true, trailerssemi = true, woodtrailers = true,
        woodharvestertrailers = true, animaltransport = true,
    }
    -- Towed/mounted working implements (process the field/material, no cargo hauling):
    local toolCategories = {
        frontloaders = true, frontloadertools = true, wheelloadertools = true,
        telehandlertools = true, skidsteertools = true, tractorfrontloaders = true,
        mowers = true, tedders = true, windrowers = true, mowerconditioners = true,
        balers = true, balersround = true, balersquare = true, balewrappers = true,
        cultivators = true, plows = true, powerharrows = true, rollers = true,
        sowingmachines = true, seeders = true, planters = true, precisionseeders = true,
        sprayers = true, spreaders = true, fertilizerspreaders = true,
        weeders = true, stonepickers = true, stonecrushers = true, mulchers = true,
        subsoilers = true, frontweights = true, weights = true,
    }

    local function vehicleTypeName(v)
        -- Shop category takes precedence — mapHotspotType is unreliable for trucks,
        -- cars, trailers and tools alike.
        local cat = storeCategory(v)
        if cat ~= nil then
            if cat == "trucks"        then return "TRUCK"   end
            if cat == "cars"          then return "CAR"     end
            if trailerCategories[cat] then return "TRAILER" end
            if toolCategories[cat]    then return "TOOL"    end
        end

        -- Universal net for unknown categories (e.g. mod trailers like "trailerssemi"):
        -- the coupling (inputAttacherJoint) reliably separates cargo trailers from
        -- mounted implements. Only the special cases handled by the category lists
        -- above (Wechselbrücke via implement, baler via trailerLow) need overriding.
        local ia = v.spec_attachable and v.spec_attachable.inputAttacherJoints
        if ia ~= nil and v.spec_motorized == nil then
            local n = AttacherJoints and AttacherJoints.jointTypeNameToInt
            if n ~= nil then
                for _, j in ipairs(ia) do
                    local jt = j.jointType
                    if jt == n.semitrailer or jt == n.trailer or jt == n.trailerLow then
                        return "TRAILER"
                    end
                end
                for _, j in ipairs(ia) do
                    local jt = j.jointType
                    if jt == n.implement or jt == n.frontloader or jt == n.attachableFrontloader then
                        return "TOOL"
                    end
                end
            end
        end

        local t = v.mapHotspotType
        if t == nil then return "VEHICLE" end
        local constName = hotspotTypeNames[t] or ""
        if constName:find("COMBINE") then return "HARVESTER" end
        if constName:find("TRAILER") then return "TRAILER"   end
        if constName:find("TRUCK")   then return "TRUCK"     end
        if constName:find("CAR")     then return "CAR"       end
        if constName:find("TOOL")    then return "TOOL"      end
        if constName:find("TRACTOR") then return "TRACTOR"   end
        return "TRACTOR"
    end

    -- Classifies a truck's build type by its attacher-joint types and load specs:
    --   "tractorUnit" — Sattelzugmaschine: has a fifth-wheel "semitrailer" joint
    --   "hooklift"    — Hakenlift/Abrollcontainer: has a "hookLift" joint
    --   "swapBody"    — Wechselbrücken-LKW: has an "implement" attacher joint (the
    --                   swap body mounts on the chassis via the implement joint)
    --   "rigid"       — fester Aufbau (Pritsche/Kipper): dischargeable/trailer/tensionBelts spec
    --   else → "tractorUnit" (default; e.g. plain drawbar tractors)
    -- Resolve the relevant joint-type ints + an int→name reverse map once.
    local semitrailerJointType = nil
    local hookLiftJointType    = nil
    local implementJointType   = nil
    local jointIntToName       = nil
    if AttacherJoints ~= nil and type(AttacherJoints.jointTypeNameToInt) == "table" then
        semitrailerJointType = AttacherJoints.jointTypeNameToInt.semitrailer
        hookLiftJointType    = AttacherJoints.jointTypeNameToInt.hookLift
        implementJointType   = AttacherJoints.jointTypeNameToInt.implement
        jointIntToName = {}
        for name, intv in pairs(AttacherJoints.jointTypeNameToInt) do
            jointIntToName[intv] = name
        end
    end

    local function truckBuildKind(v)
        local aj = v.spec_attacherJoints
        local jointNames = {}
        local canSemi, canHook, canImpl = false, false, false
        if aj ~= nil and aj.attacherJoints ~= nil then
            for _, joint in ipairs(aj.attacherJoints) do
                local nm = (jointIntToName and jointIntToName[joint.jointType]) or tostring(joint.jointType)
                jointNames[#jointNames + 1] = nm
                if semitrailerJointType ~= nil and joint.jointType == semitrailerJointType then canSemi = true end
                if hookLiftJointType    ~= nil and joint.jointType == hookLiftJointType    then canHook = true end
                if implementJointType   ~= nil and joint.jointType == implementJointType   then canImpl = true end
            end
        end
        local hasBed = (v.spec_dischargeable ~= nil) or (v.spec_trailer ~= nil) or (v.spec_tensionBelts ~= nil)

        -- DEBUG (temporär)
        local sigs = {}
        if canSemi                     then sigs[#sigs + 1] = "semi"    end
        if canHook                     then sigs[#sigs + 1] = "hook"    end
        if canImpl                     then sigs[#sigs + 1] = "impl"    end
        if v.spec_dischargeable ~= nil then sigs[#sigs + 1] = "disch"   end
        if v.spec_trailer       ~= nil then sigs[#sigs + 1] = "trailer" end
        if v.spec_tensionBelts  ~= nil then sigs[#sigs + 1] = "belts"   end
        sigs[#sigs + 1] = "joints:[" .. table.concat(jointNames, " ") .. "]"
        -- DEBUG (temporär): alle spec_-Namen dumpen, um ein Wechselbrücken-Merkmal zu finden
        local specNames = {}
        for k, _ in pairs(v) do
            if type(k) == "string" and k:sub(1, 5) == "spec_" then
                specNames[#specNames + 1] = k:sub(6)
            end
        end
        table.sort(specNames)
        sigs[#sigs + 1] = "specs:[" .. table.concat(specNames, " ") .. "]"
        local dbg = table.concat(sigs, ",")

        local kind
        if canSemi then kind = "tractorUnit"
        elseif canHook then kind = "hooklift"
        elseif canImpl then kind = "swapBody"
        elseif hasBed then kind = "rigid"
        else kind = "tractorUnit" end
        return kind, dbg
    end

    -- Maps store category → functional trailer kind (shown in the detail panel and
    -- used to pick the map icon). Driven by the shop category, which is the only
    -- reliable signal (mapHotspotType mis-types trailers as HARVESTER).
    local trailerKindByCategory = {
        trailers = "kipper", tippers = "kipper", tipper = "kipper",
        lowloaders = "tieflader", lowdumper = "tieflader", lowdumpers = "tieflader",
        augerwagons = "ueberladewagen",
        loaderwagons = "ladewagen",
        baleloaders = "ballentransport", baletransport = "ballentransport",
        trailerschangingsystem = "wechselbruecke", hooklifttrailers = "container",
        slurrytanks = "guellefass",
        watertrailers = "wassertank",
        manuretransport = "mist", manurespreaders = "mist",
        semitrailers = "auflieger",
        woodtrailers = "holz", woodharvestertrailers = "holz",
        animaltransport = "tiertransport",
    }

    -- Classifies a TRAILER: returns
    --   kind     — functional type (kipper, ladewagen, ueberladewagen, ballentransport,
    --              wechselbruecke (swap body), container (hook-lift), guellefass,
    --              wassertank, mist, tieflader, holz, tiertransport, auflieger, or
    --              "anhaenger" as a generic fallback)
    --   coupling — how it hitches: "auflieger" (fifth-wheel), "deichsel" (drawbar),
    --              "angebaut" (3-point/implement), "frontlader" (front-loader tool)
    local function trailerBuildKind(v)
        local ia = v.spec_attachable and v.spec_attachable.inputAttacherJoints
        local coupling = "deichsel"
        local inJointNames = {}
        if ia ~= nil then
            for _, j in ipairs(ia) do
                local nm = (jointIntToName and jointIntToName[j.jointType]) or tostring(j.jointType)
                inJointNames[#inJointNames + 1] = nm
                if nm == "semitrailer" then coupling = "auflieger"
                elseif nm == "implement" and coupling == "deichsel" then coupling = "angebaut"
                elseif (nm == "frontloader" or nm == "attachableFrontloader") and coupling == "deichsel" then coupling = "frontlader"
                end
            end
        end

        local cat = storeCategory(v)
        local kind = (cat and trailerKindByCategory[cat]) or nil
        if kind == nil then
            -- spec-based fallback for trailers whose category we don't map
            if v.spec_dischargeable ~= nil or v.spec_fillVolume ~= nil then
                kind = "kipper"
            elseif coupling == "auflieger" then
                kind = "auflieger"
            else
                kind = "anhaenger"
            end
        end

        -- DEBUG: key specs
        local specNames = {}
        for k, _ in pairs(v) do
            if type(k) == "string" and k:sub(1, 5) == "spec_" then
                specNames[#specNames + 1] = k:sub(6)
            end
        end
        table.sort(specNames)
        -- DEBUG: fill types with capacity
        local fillDescs = {}
        if v.spec_fillUnit and v.spec_fillUnit.fillUnits then
            for _, fu in ipairs(v.spec_fillUnit.fillUnits) do
                if fu.capacity ~= nil and fu.capacity > 0 then
                    local ft = g_fillTypeManager and g_fillTypeManager:getFillTypeByIndex(fu.fillType)
                    local name = ft and ft.name or tostring(fu.fillType)
                    fillDescs[#fillDescs + 1] = name .. "(" .. math.floor(fu.capacity) .. ")"
                end
            end
        end
        local dbg = "cat:" .. (cat or "?") .. " in:[" .. table.concat(inJointNames, " ") .. "] fills:[" .. table.concat(fillDescs, " ") .. "] specs:[" .. table.concat(specNames, " ") .. "]"
        return kind, coupling, dbg
    end

    -- DEBUG (temporär): Joint-Typen jedes Fahrzeugs — out:[was an ihm andockt] /
    -- in:[womit es selbst andockt (inputAttacherJoint → Auflieger vs Anhänger)].
    local function jointDbgFor(v)
        local function names(list)
            local t = {}
            if list ~= nil then
                for _, j in ipairs(list) do
                    t[#t + 1] = (jointIntToName and jointIntToName[j.jointType]) or tostring(j.jointType)
                end
            end
            return table.concat(t, " ")
        end
        local out = (v.spec_attacherJoints and v.spec_attacherJoints.attacherJoints)
                    and names(v.spec_attacherJoints.attacherJoints) or ""
        local inp = (v.spec_attachable and v.spec_attachable.inputAttacherJoints)
                    and names(v.spec_attachable.inputAttacherJoints) or ""
        return "out:[" .. out .. "] in:[" .. inp .. "]"
    end

    -- Mod availability flags (checked once per collect cycle)
    local hasEnhancedVehicle  = g_modIsLoaded["FS25_EnhancedVehicle"]  == true
    local hasVehicleInspector = g_modIsLoaded["FS25_VehicleInspector"] == true
    local hasAutoDrive        = g_modIsLoaded["FS25_AutoDrive"]        == true


    -- Build fuel fillType index lookup once for the whole loop
    local fuelFillTypeIndices = {}
    if g_fillTypeManager and g_fillTypeManager.fillTypes then
        for idx, ft in ipairs(g_fillTypeManager.fillTypes) do
            if ft.name == "DIESEL" or ft.name == "ELECTRICCHARGE" or ft.name == "METHANE" then
                fuelFillTypeIndices[idx] = ft.name
            end
        end
    end

    for _, vehicle in pairs(g_currentMission.vehicleSystem.vehicles) do
        -- skip pallets, bales, shipping containers — only real machines
        if vehicle.isPallet or vehicle.isShippingContainer then
        elseif vehicle.mapHotspotType == nil then
        elseif vehicle.rootNode == nil then
        elseif vehicle.getOwnerFarmId == nil or vehicle:getOwnerFarmId() ~= farmId then
        else
            local x, _, z = getWorldTranslation(vehicle.rootNode)
            local dx, _, dz = localDirectionToWorld(vehicle.rootNode, 0, 0, 1)
            local rot = -MathUtil.getYRotationFromDirection(dx, dz) + math.pi

            local fillPct = nil
            local fillLiter = nil
            local fuelPct = nil
            local fuelLiter = nil
            local tanks   = FarmMonitor.arr()
            if vehicle.spec_fillUnit ~= nil and vehicle.spec_fillUnit.fillUnits ~= nil then
                local totalLevel, totalCap = 0, 0
                local fuelLevel,  fuelCap  = 0, 0
                local mainTankEntry = nil   -- showOnHud non-fuel tank (game-defined primary cargo)
                for _, fu in ipairs(vehicle.spec_fillUnit.fillUnits) do
                    local level = fu.fillLevel or 0
                    local cap   = fu.capacity  or 0
                    -- ignore math.huge (unlimited) tanks for aggregates
                    if cap < 1e9 then
                        totalLevel = totalLevel + level
                        totalCap   = totalCap   + cap
                        if fuelFillTypeIndices[fu.fillType] then
                            fuelLevel = fuelLevel + level
                            fuelCap   = fuelCap   + cap
                        elseif cap > 0 then
                            -- per-tank entry: immer exportieren, auch wenn leer/UNKNOWN
                            local ft = g_fillTypeManager and g_fillTypeManager:getFillTypeByIndex(fu.fillType)
                            local ftName = ft and ft.name or ""
                            if ftName == "UNKNOWN" then ftName = "" end
                            local entry = FarmMonitor.obj(
                                "name",  ftName,
                                "pct",   MathUtil.round(level / cap * 100),
                                "liter", MathUtil.round(level),
                                "cap",   MathUtil.round(cap)
                            )
                            table.insert(tanks, entry)
                            -- Main cargo tank = first showOnHud non-fuel unit (game-defined)
                            if mainTankEntry == nil and fu.showOnHud == true then
                                mainTankEntry = entry
                            end
                        end
                    end
                end
                -- Mark main cargo tank so the dashboard can highlight it
                if mainTankEntry ~= nil then
                    mainTankEntry.main = true
                    table.insert(mainTankEntry.__order, "main")
                end
                if totalCap > 0 then
                    fillPct   = MathUtil.round(totalLevel / totalCap * 100)
                    fillLiter = MathUtil.round(totalLevel)
                end
                if fuelCap > 0 then
                    fuelPct   = MathUtil.round(fuelLevel / fuelCap * 100)
                    fuelLiter = MathUtil.round(fuelLevel)
                end
            end

            -- ── Loaded pallets ───────────────────────────────────────────
            local pallets = FarmMonitor.arr()
            pcall(function()
                local palletMap = {}
                local function addPalletObj(obj)
                    if obj == nil or not obj.isPallet then return end
                    local spec = obj.spec_fillUnit
                    if spec == nil or spec.fillUnits == nil then return end
                    for _, fu in ipairs(spec.fillUnits) do
                        local cap = fu.capacity or 0
                        if cap > 0 then
                            local ftIdx = fu.fillType or 0
                            local level = MathUtil.round(fu.fillLevel or 0)
                            local ft = g_fillTypeManager and g_fillTypeManager:getFillTypeByIndex(ftIdx)
                            local ftName  = (ft and ft.name) or ""
                            if ftName == "UNKNOWN" then ftName = "" end
                            local ftTitle = (ft and ft.title) or ftName
                            if palletMap[ftIdx] == nil then
                                palletMap[ftIdx] = {name = ftName, title = ftTitle, count = 0, litersEach = MathUtil.round(cap), totalLiters = 0}
                            end
                            palletMap[ftIdx].count = palletMap[ftIdx].count + 1
                            palletMap[ftIdx].totalLiters = palletMap[ftIdx].totalLiters + level
                            break -- one entry per pallet
                        end
                    end
                end
                -- Method 1: dynamic mount attacher (object IS the key)
                if vehicle.spec_dynamicMountAttacher ~= nil then
                    local mounts = vehicle.spec_dynamicMountAttacher.dynamicMountedObjects
                    if mounts ~= nil then
                        for obj, _ in pairs(mounts) do
                            addPalletObj(obj)
                        end
                    end
                end
                -- Method 2: tension belts (pallets strapped to flatbed)
                if vehicle.spec_tensionBelts ~= nil then
                    local spec = vehicle.spec_tensionBelts
                    if spec.objectsToJoint ~= nil then
                        for _, objectData in pairs(spec.objectsToJoint) do
                            addPalletObj(objectData.object)
                        end
                    end
                end
                for _, pd in pairs(palletMap) do
                    table.insert(pallets, FarmMonitor.obj(
                        "name",        pd.name,
                        "title",       pd.title,
                        "count",       pd.count,
                        "litersEach",  pd.litersEach,
                        "totalLiters", pd.totalLiters
                    ))
                end
            end)

            local damage = 0
            local wear   = 0
            if vehicle.spec_wearable ~= nil then
                if vehicle.spec_wearable.getDamageAmount ~= nil then
                    local ok2, val = pcall(function() return vehicle.spec_wearable:getDamageAmount() end)
                    if ok2 and val then damage = MathUtil.round(val * 100) end
                end
                if vehicle.spec_wearable.getWearTotalAmount ~= nil then
                    local ok3, val = pcall(function() return vehicle.spec_wearable:getWearTotalAmount() end)
                    if ok3 and val then wear = MathUtil.round(val * 100) end
                end
            end

            local isEntered    = vehicle.spec_enterable ~= nil and vehicle.spec_enterable.isEntered == true
            local isAIActive   = vehicle.getIsAIActive ~= nil and vehicle:getIsAIActive() == true
            local workerName, workerJob = nil, nil
            if isAIActive then workerName, workerJob = FarmMonitor.workerOf(vehicle) end
            local driverName   = nil
            if isEntered and vehicle.spec_enterable ~= nil then
                local uid = vehicle.spec_enterable.controllerUserId
                if uid and g_currentMission.userManager ~= nil then
                    local user = g_currentMission.userManager:getUserByUserId(uid)
                    if user ~= nil then driverName = user:getNickname() end
                end
            end
            local motorRunning = vehicle.getIsMotorStarted ~= nil and vehicle:getIsMotorStarted() == true
            local motorized    = vehicle.spec_motorized ~= nil
            local speed = 0
            if vehicle.getLastSpeed ~= nil then
                local ok, s = pcall(function() return vehicle:getLastSpeed() end)
                if ok and s and s > 0 then speed = MathUtil.round(s * 10) / 10 end
            end
            if speed == 0 then
                speed = MathUtil.round((vehicle.lastSpeed or vehicle.lastSpeedReal or 0) * 3.6 * 10) / 10
            end

            -- rootId: ID of the root vehicle in the attachment chain
            local rootId = tostring(vehicle.rootNode)
            if vehicle.rootVehicle ~= nil and vehicle.rootVehicle.rootNode ~= nil then
                rootId = tostring(vehicle.rootVehicle.rootNode)
            end

            -- netId: network-synchronised object ID via NetworkUtil — identical on client
            -- and server in all MP scenarios (SP, player-hosted, dedicated server).
            -- Used by the dashboard to identify vehicles in IPC commands cross-process.
            local netId = FarmMonitor:getNetworkId(vehicle)

            local name = ""
            if vehicle.getName ~= nil then name = vehicle:getName() or "" end

            -- ── Enhanced Vehicle (optional mod) ──────────────────────────
            local evFrontDiff = nil
            local evRearDiff  = nil
            local evDriveMode = nil
            if hasEnhancedVehicle and vehicle.vData ~= nil and vehicle.vData.is ~= nil then
                pcall(function()
                    if vehicle.vData.is[1] ~= nil then evFrontDiff = vehicle.vData.is[1] == true end
                    if vehicle.vData.is[2] ~= nil then evRearDiff  = vehicle.vData.is[2] == true end
                    if vehicle.vData.is[3] ~= nil then evDriveMode = vehicle.vData.is[3] end
                    -- 0=2WD, 1=4WD, 2=FWD
                end)
            end

            -- ── Vehicle Inspector SpeedControl (optional mod) ─────────────
            local viPresets   = nil
            local viActiveKey = nil
            if hasVehicleInspector and vehicle.spec_speedControl ~= nil then
                local sc = vehicle.speedControl
                if sc ~= nil and sc.keys ~= nil then
                    pcall(function()
                        viPresets = FarmMonitor.arr()
                        for i = 1, 3 do
                            local k = sc.keys[i]
                            if k then
                                table.insert(viPresets, FarmMonitor.obj(
                                    "speed",    MathUtil.round(k.speed or 0),
                                    "isActive", k.isActive == true
                                ))
                            end
                        end
                        viActiveKey = sc.currentKey
                    end)
                end
            end

            -- ── AutoDrive (optional mod) ─────────────────────────────────
            -- ── Courseplay (optional mod) ─────────────────────────────────
            local cpActive               = nil
            local cpJobType              = nil
            local cpInfoText             = nil
            local cpWaypointCurrent      = nil
            local cpWaypointTotal        = nil
            local cpRemainingTime        = nil
            local cpNumBalesLeft         = nil
            local cpWaitingForUnload     = nil
            local cpHarvesterManeuvering = nil
            if vehicle.getIsCpActive ~= nil then
                pcall(function()
                    if not vehicle:getIsCpActive() then return end
                    cpActive = true
                    if vehicle:getIsCpFieldWorkActive() then
                        cpJobType = "fieldWork"
                    elseif vehicle:getIsCpCombineUnloaderActive() then
                        cpJobType = "combineUnloader"
                    else
                        local j = vehicle.getJob and vehicle:getJob()
                        if j and j.name then cpJobType = j.name end
                    end
                    if vehicle.getCpStatus then
                        local st = vehicle:getCpStatus()
                        if st then
                            if st.currentWaypointIx and st.currentWaypointIx > 0 then
                                cpWaypointCurrent = st.currentWaypointIx
                            end
                            if st.numberOfWaypoints and st.numberOfWaypoints > 0 then
                                cpWaypointTotal = st.numberOfWaypoints
                            end
                            if st.remainingTimeText and st.remainingTimeText ~= "" then
                                cpRemainingTime = st.remainingTimeText
                            end
                            if st.numBalesLeftOver and st.numBalesLeftOver > 0 then
                                cpNumBalesLeft = st.numBalesLeftOver
                            end
                        end
                    end
                    if vehicle.getCpActiveInfoTexts then
                        local texts = vehicle:getCpActiveInfoTexts()
                        for _, t in pairs(texts) do
                            if t and t.name then
                                cpInfoText = t.name
                                break
                            end
                        end
                    end
                    if vehicle.getIsCpHarvesterWaitingForUnload then
                        if vehicle:getIsCpHarvesterWaitingForUnload() then
                            cpWaitingForUnload = true
                        end
                        if vehicle:getIsCpHarvesterManeuvering() then
                            cpHarvesterManeuvering = true
                        end
                    end
                end)
            end

            local adActive           = nil
            local adMode             = nil
            local adDriverName       = nil
            local adDestination      = nil
            local adDestination2     = nil
            local adRemainingTime    = nil
            local adFillType         = nil
            local adSelectedFillTypes = nil
            local adLoopCounter      = nil
            local adLoopsDone        = nil
            local adCurrentTarget    = nil
            local adBlocked          = nil
            local adError            = nil
            local adOnRouteToRefuel  = nil
            local adOnRouteToPark    = nil
            local adIsLoading        = nil
            local adIsUnloading      = nil
            local adModeState        = nil
            local adSpeedLimit       = nil
            local adFieldSpeedLimit  = nil
            local adLoadByFillLevel  = nil
            local adAutoUnloadTarget = nil
            local adAutoPickupTarget = nil
            local adStartHelper      = nil
            local adUsedHelper       = nil
            local adParkDestination  = nil
            local adCurrentTaskInfo  = nil
            local adHarvesterPairingOk = nil
            local adSettings           = nil
            if hasAutoDrive and vehicle.ad ~= nil and vehicle.ad.stateModule ~= nil then
                pcall(function()
                    local sm = vehicle.ad.stateModule
                    adActive      = sm:isActive() == true
                    adMode        = sm:getMode()
                    adDriverName  = sm:getName()
                    adDestination = sm:getFirstMarkerName()
                    if sm.secondMarker ~= nil then
                        adDestination2 = sm.secondMarker.name
                    end
                    local t = sm.remainingDriveTime
                    if t and t > 0 then adRemainingTime = MathUtil.round(t) end
                    -- Fill types only for modes that use them (2=PickupAndDeliver, 3=DeliverTo, 4=Load)
                    if adMode == 2 or adMode == 3 or adMode == 4 then
                        -- Primary (currently active) fill type
                        local ftIdx = sm:getFillType()
                        if ftIdx and ftIdx > 1 then
                            local ft = g_fillTypeManager:getFillTypeByIndex(ftIdx)
                            if ft then adFillType = ft.name end
                        end
                        -- Full multi-selection list
                        local ok_sft, sft = pcall(function() return sm:getSelectedFillTypes() end)
                        if ok_sft and sft and #sft > 0 then
                            local arr = {}
                            for _, idx in ipairs(sft) do
                                if idx > 1 then
                                    local ft = g_fillTypeManager:getFillTypeByIndex(idx)
                                    if ft then table.insert(arr, ft.name) end
                                end
                            end
                            if #arr > 0 then adSelectedFillTypes = arr end
                        end
                        -- Fallback: if no list but primary known, wrap it
                        if adSelectedFillTypes == nil and adFillType ~= nil then
                            adSelectedFillTypes = {adFillType}
                        end
                    end
                    -- Loop counter (0 = infinite, always export when AD present)
                    -- Use individual pcalls: AD uses metatables, nil-checks on methods don't work
                    local ok_lc, lc = pcall(function() return sm:getLoopCounter() end)
                    if ok_lc and lc ~= nil then
                        adLoopCounter = lc
                        local ok_ld, ld = pcall(function() return sm:getLoopsDone() end)
                        if ok_ld and ld ~= nil then adLoopsDone = ld end
                    end
                    -- Current active target leg
                    if adMode == 2 then
                        -- PickupAndDeliver: state-based detection
                        local ok_gm, modeObj = pcall(function() return sm:getCurrentMode() end)
                        if ok_gm and modeObj and modeObj.state then
                            local s = modeObj.state
                            if s == 2 or s == 8 then adCurrentTarget = 1
                            elseif s == 3 or s == 7 then adCurrentTarget = 2
                            end
                        end
                    elseif adMode == 5 and adDestination2 ~= nil then
                        -- CombineUnloader: table-based states, compare via class metatable
                        -- Marker 1 (firstMarker)  = Wartepunkt (wait/start near field)
                        -- Marker 2 (secondMarker) = Entladeort (unload delivery point)
                        local ok_gm, modeObj = pcall(function() return sm:getCurrentMode() end)
                        if ok_gm and modeObj and modeObj.state then
                            if modeObj.state == modeObj.STATE_DRIVE_TO_UNLOAD then
                                adCurrentTarget = 2   -- driving to unload = Marker 2
                            elseif modeObj.state == modeObj.STATE_DRIVE_TO_START
                                or modeObj.state == modeObj.STATE_WAIT_TO_BE_CALLED then
                                adCurrentTarget = 1   -- at/towards wait point = Marker 1
                            end
                        end
                    end
                    -- Extended AD state fields
                    if vehicle.ad.isStoppingWithError == true then adError = true end
                    if vehicle.ad.onRouteToRefuel == true then adOnRouteToRefuel = true end
                    if vehicle.ad.onRouteToPark   == true then adOnRouteToPark   = true end
                    if vehicle.ad.specialDrivingModule ~= nil
                        and vehicle.ad.specialDrivingModule.isBlocked == true then
                        adBlocked = true
                    end
                    if vehicle.ad.trailerModule ~= nil then
                        if vehicle.ad.trailerModule.isLoading   == true then adIsLoading   = true end
                        if vehicle.ad.trailerModule.isUnloading == true then adIsUnloading = true end
                    end
                    -- Mode state string (CombineUnloader mode 5 — table-based states)
                    if adActive and adMode == 5 then
                        local ok_ms, ms = pcall(function() return sm:getCurrentMode() end)
                        if ok_ms and ms and ms.state then
                            if     ms.state == ms.STATE_WAIT_TO_BE_CALLED          then adModeState = "waitToBeCalled"
                            elseif ms.state == ms.STATE_DRIVE_TO_COMBINE           then adModeState = "driveToCombine"
                            elseif ms.state == ms.STATE_FOLLOW_COMBINE
                                or ms.state == ms.STATE_ACTIVE_UNLOAD_COMBINE
                                or ms.state == ms.STATE_FOLLOW_CURRENT_UNLOADER    then adModeState = "followCombine"
                            elseif ms.state == ms.STATE_DRIVE_TO_UNLOAD            then adModeState = "driveToUnload"
                            elseif ms.state == ms.STATE_DRIVE_TO_START             then adModeState = "driveToStart"
                            elseif ms.state == ms.STATE_REVERSE_FROM_BAD_LOCATION  then adModeState = "reverseFromBadLocation"
                            end
                        end
                    end
                    -- Speed limits
                    local ok_sl, sl = pcall(function() return sm:getSpeedLimit() end)
                    if ok_sl and sl and sl > 0 then adSpeedLimit = MathUtil.round(sl) end
                    local ok_fsl, fsl = pcall(function() return sm:getFieldSpeedLimit() end)
                    if ok_fsl and fsl and fsl > 0 then adFieldSpeedLimit = MathUtil.round(fsl) end
                    -- Toggle states
                    local ok_lbfl, lbfl = pcall(function() return sm:getLoadByFillLevel() end)
                    if ok_lbfl then adLoadByFillLevel = lbfl == true end
                    local ok_aut, aut = pcall(function() return sm:getAutomaticUnloadTarget() end)
                    if ok_aut then adAutoUnloadTarget = aut == true end
                    local ok_apt, apt = pcall(function() return sm:getAutomaticPickupTarget() end)
                    if ok_apt then adAutoPickupTarget = apt == true end
                    local ok_sh, sh = pcall(function() return sm:getStartHelper() end)
                    if ok_sh then adStartHelper = sh == true end
                    local ok_uh, uh = pcall(function() return sm:getUsedHelper() end)
                    if ok_uh and uh ~= nil then adUsedHelper = uh end
                    -- Park destination (-1 = none configured)
                    local ok_pd, pd = pcall(function() return sm:getParkDestinationAtJobFinished() end)
                    if ok_pd then adParkDestination = pd end
                    -- Current task info string
                    local ok_ti, ti = pcall(function() return sm:getCurrentLocalizedTaskInfo() end)
                    if ok_ti and ti and ti ~= "" then adCurrentTaskInfo = ti end
                    -- Harvester pairing ok (CombineUnloader mode 5 only)
                    if adMode == 5 then
                        local ok2, pairing = pcall(function() return sm:getHarvesterPairingOk() end)
                        if ok2 and pairing == true then adHarvesterPairingOk = true end
                    end
                    -- Vehicle settings (current index per setting)
                    if vehicle.ad.settings ~= nil then
                        adSettings = {}
                        for _, sName in ipairs({
                            "cornerSpeed", "pipeOffset", "followDistance", "unloadFillLevel",
                            "exitField", "restrictToField", "followOnlyOnField", "avoidFruit",
                            "parkInField", "rotateTargets", "autoRefuel", "autoRepair",
                            "enableParkAtJobFinished", "autoTipSide", "autoTrailerCover",
                            "ALUnload", "ALUnloadWaitTime",
                            "preCallLevel", "callSecondUnloader", "activeUnloading", "chaseSide"
                        }) do
                            local s = vehicle.ad.settings[sName]
                            if s ~= nil then adSettings[sName] = s.current end
                        end
                    end
                end)
            end

            local vType = vehicleTypeName(vehicle)
            local vobj = FarmMonitor.obj(
                "id",          tostring(vehicle.rootNode),
                "netId",       netId,
                "name",        name,
                "type",        vType,
                "x",           MathUtil.round(x * 10) / 10,
                "z",           MathUtil.round(z * 10) / 10,
                "rot",         MathUtil.round(rot * 1000) / 1000,
                "fillPct",     fillPct,
                "fillLiter",   fillLiter,
                "fuelPct",     fuelPct,
                "fuelLiter",   fuelLiter,
                "tanks",       tanks,
                "pallets",     pallets,
                "damage",      damage,
                "wear",        wear,
                "isEntered",   isEntered,
                "driverName",  driverName,
                "isAIActive",  isAIActive,
                "workerName",  workerName,
                "workerJob",   workerJob,
                "aiStop",      FarmMonitor.aiStopObj(FarmMonitor.aiStops[vehicle]),
                "motorRunning", motorRunning,
                "motorized",   motorized,
                "speed",       speed,
                "rootId",      rootId,
                "evFrontDiff", evFrontDiff,
                "evRearDiff",  evRearDiff,
                "evDriveMode", evDriveMode,
                "viPresets",        viPresets,
                "viActiveKey",      viActiveKey,
                "adActive",         adActive,
                "adMode",           adMode,
                "adDriverName",     adDriverName,
                "adDestination",    adDestination,
                "adDestination2",   adDestination2,
                "adRemainingTime",  adRemainingTime,
                "adFillType",          adFillType,
                "adSelectedFillTypes", adSelectedFillTypes,
                "adLoopCounter",    adLoopCounter,
                "adLoopsDone",      adLoopsDone,
                "adCurrentTarget",   adCurrentTarget,
                "adBlocked",         adBlocked,
                "adError",           adError,
                "adOnRouteToRefuel", adOnRouteToRefuel,
                "adOnRouteToPark",   adOnRouteToPark,
                "adIsLoading",       adIsLoading,
                "adIsUnloading",     adIsUnloading,
                "adModeState",           adModeState,
                "adSpeedLimit",          adSpeedLimit,
                "adFieldSpeedLimit",     adFieldSpeedLimit,
                "adLoadByFillLevel",     adLoadByFillLevel,
                "adAutoUnloadTarget",    adAutoUnloadTarget,
                "adAutoPickupTarget",    adAutoPickupTarget,
                "adStartHelper",         adStartHelper,
                "adUsedHelper",          adUsedHelper,
                "adParkDestination",     adParkDestination,
                "adCurrentTaskInfo",     adCurrentTaskInfo,
                "adHarvesterPairingOk",  adHarvesterPairingOk,
                "adIsHarvester",         vehicle.spec_combine ~= nil or nil,
                "adSettings",            adSettings,
                "cpActive",              cpActive,
                "cpJobType",             cpJobType,
                "cpInfoText",            cpInfoText,
                "cpWaypointCurrent",     cpWaypointCurrent,
                "cpWaypointTotal",       cpWaypointTotal,
                "cpRemainingTime",       cpRemainingTime,
                "cpNumBalesLeft",        cpNumBalesLeft,
                "cpWaitingForUnload",    cpWaitingForUnload,
                "cpHarvesterManeuvering", cpHarvesterManeuvering
            )
            -- Truck build type (only for trucks): "tractorUnit" (Sattelzugmaschine)
            -- or "rigid" (fester Aufbau) → drives which map icon the dashboard shows.
            if vType == "TRUCK" then
                local tk, tdbg = truckBuildKind(vehicle)
                vobj.truckKind = tk
                table.insert(vobj.__order, "truckKind")
                vobj.truckDbg = tdbg          -- DEBUG (temporär), nach Verifikation entfernen
                table.insert(vobj.__order, "truckDbg")
            end
            -- Trailer classification: functional kind + coupling → drives detail panel
            -- and the map icon. Only for real cargo trailers (vType is now category-based).
            if vType == "TRAILER" then
                local tk, tcoup, tdbg = trailerBuildKind(vehicle)
                vobj.trailerKind = tk
                table.insert(vobj.__order, "trailerKind")
                vobj.trailerCoupling = tcoup
                table.insert(vobj.__order, "trailerCoupling")
                vobj.trailerDbg = tdbg        -- DEBUG (temporär), nach Verifikation entfernen
                table.insert(vobj.__order, "trailerDbg")
            elseif vehicle.spec_attachable ~= nil and vehicle.spec_motorized == nil then
                -- DEBUG (temporär): non-TRAILER attachables (e.g. trailers mis-typed as
                -- HARVESTER) → show cat so we can extend trailerCategories.
                local _, _, tdbg = trailerBuildKind(vehicle)
                vobj.trailerDbg = tdbg
                table.insert(vobj.__order, "trailerDbg")
            end
            -- DEBUG (temporär): Joint-Typen für ALLE Fahrzeuge (in/out)
            local jd = jointDbgFor(vehicle)
            if jd ~= "out:[] in:[]" then
                vobj.jdbg = jd
                table.insert(vobj.__order, "jdbg")
            end
            table.insert(result, vobj)
        end
    end

    if g_currentMission.playerSystem ~= nil then
        for _, player in pairs(g_currentMission.playerSystem.players) do
            if player ~= nil and player.rootNode ~= nil then
                local x, z, rot
                local okV, cv = pcall(function() return player:getCurrentVehicle() end)
                if okV and cv ~= nil and cv.rootNode ~= nil then
                    -- in vehicle: identical formula to vehicle export
                    local vx, _, vz = getWorldTranslation(cv.rootNode)
                    local dx, _, dz = localDirectionToWorld(cv.rootNode, 0, 0, 1)
                    x, z = vx, vz
                    rot = -MathUtil.getYRotationFromDirection(dx, dz) + math.pi
                else
                    -- on foot: rootNode position, graphicsRootNode for body direction
                    local wx, _, wz = getWorldTranslation(player.rootNode)
                    x, z = wx, wz
                    local graphicsNode = player.graphicsComponent and player.graphicsComponent.graphicsRootNode
                    if graphicsNode ~= nil then
                        local dx, _, dz = localDirectionToWorld(graphicsNode, 0, 0, 1)
                        rot = -MathUtil.getYRotationFromDirection(dx, dz) + math.pi
                    else
                        rot = 0
                    end
                end
                local ok, nick = pcall(function() return player:getNickname() end)
                local playerName = (ok and nick and nick ~= "") and nick or "Player"
                local farmColor = nil
                if player.farmId ~= nil and g_farmManager ~= nil then
                    local farm = g_farmManager:getFarmById(player.farmId)
                    if farm ~= nil and Farm ~= nil and Farm.COLORS ~= nil and farm.color ~= nil then
                        local c = Farm.COLORS[farm.color]
                        if c ~= nil then
                            farmColor = string.format("#%02x%02x%02x",
                                math.min(255, math.floor((c[1] or 0) * 255)),
                                math.min(255, math.floor((c[2] or 0) * 255)),
                                math.min(255, math.floor((c[3] or 0) * 255)))
                        end
                    end
                end
                table.insert(result, FarmMonitor.obj(
                    "id",        "player_" .. tostring(player.rootNode),
                    "name",      playerName,
                    "type",      "PLAYER",
                    "farmColor", farmColor,
                    "x",         MathUtil.round(x * 10) / 10,
                    "z",         MathUtil.round(z * 10) / 10,
                    "rot",       MathUtil.round((rot or 0) * 1000) / 1000,
                    "fillPct",   nil,
                    -- The player at this keyboard: the map follows it (multiplayer lists everyone).
                    "isLocal",   (g_localPlayer ~= nil and player == g_localPlayer) or nil
                ))
            end
        end
    end

    return result
end

-- ---------------------------------------------------------------------------
-- Helper: Placeable-Ankerliste für Paletten-Gruppierung
-- ---------------------------------------------------------------------------

function FarmMonitor:buildPlaceableAnchors(farmId)
    local anchors = {}
    if g_currentMission.placeableSystem == nil then return anchors end
    for _, placeable in ipairs(g_currentMission.placeableSystem.placeables) do
        if (placeable.ownerFarmId == farmId or placeable.ownerFarmId == 0) and placeable.rootNode ~= nil then
            local x, _, z = getWorldTranslation(placeable.rootNode)
            table.insert(anchors, {
                id   = placeable:getUniqueId() or "",
                name = FarmMonitor:placeableName(placeable),
                x    = x,
                z    = z,
            })
        end
    end
    return anchors
end

function FarmMonitor:nearestAnchor(anchors, px, pz, radius2)
    local bestId   = "outside"
    local bestName = "Außenbereich"
    local bestDist = math.huge
    for _, anchor in ipairs(anchors) do
        local dx = px - anchor.x
        local dz = pz - anchor.z
        local d2 = dx*dx + dz*dz
        if d2 < radius2 and d2 < bestDist then
            bestDist = d2
            bestId   = anchor.id
            bestName = anchor.name
        end
    end
    return bestId, bestName
end

-- ---------------------------------------------------------------------------
-- Silos
-- ---------------------------------------------------------------------------

function FarmMonitor:collectSilos()
    local result = FarmMonitor.arr()
    local farmId = g_currentMission:getFarmId()

    if g_currentMission.placeableSystem == nil then return result end

    for _, placeable in ipairs(g_currentMission.placeableSystem.placeables) do
        -- Standard silo
        if placeable.spec_silo ~= nil then
            local owned = (placeable.ownerFarmId == farmId or placeable.ownerFarmId == 0)
            if owned and placeable.spec_silo.storages ~= nil then
                for _, storage in ipairs(placeable.spec_silo.storages) do
                    if storage.ownerFarmId == farmId or storage.ownerFarmId == 0 then
                        local contents = FarmMonitor:readFillLevels(storage)
                        if #contents > 0 then
                            table.insert(result, {
                                uniqueId = placeable:getUniqueId() or "",
                                name     = FarmMonitor:placeableName(placeable),
                                type     = "silo",
                                capacity = storage.capacity or 0,
                                contents = contents,
                            })
                        end
                    end
                end
            end
        end

        -- Silo extension
        if placeable.spec_siloExtension ~= nil then
            local storage = placeable.spec_siloExtension.storage
            if storage ~= nil and (storage.ownerFarmId == farmId or storage.ownerFarmId == 0) then
                local contents = FarmMonitor:readFillLevels(storage)
                if #contents > 0 then
                    table.insert(result, {
                        uniqueId = placeable:getUniqueId() or "",
                        name     = FarmMonitor:placeableName(placeable),
                        type     = "siloExtension",
                        capacity = storage.capacity or 0,
                        contents = contents,
                    })
                end
            end
        end

        -- Bunker Silo (Fahrsilo / Keilsilo)
        if placeable.spec_bunkerSilo ~= nil and (placeable.ownerFarmId == farmId or placeable.ownerFarmId == 0) then
            local bs = placeable.spec_bunkerSilo.bunkerSilo
            if bs ~= nil and bs.fillLevel ~= nil and bs.fillLevel > 0 then
                local ftIdx = bs.inputFillType
                if bs.state == BunkerSilo.STATE_DRAIN or bs.state == BunkerSilo.STATE_FERMENTED then
                    ftIdx = bs.outputFillType
                end
                local stateStr = "FILL"
                if     bs.state == BunkerSilo.STATE_CLOSED     then stateStr = "CLOSED"
                elseif bs.state == BunkerSilo.STATE_DRAIN      then stateStr = "DRAIN"
                elseif bs.state == BunkerSilo.STATE_FERMENTED  then stateStr = "FERMENTED"
                end
                table.insert(result, {
                    uniqueId          = placeable:getUniqueId() or "",
                    name              = FarmMonitor:placeableName(placeable),
                    type              = "bunkerSilo",
                    fillLevel         = MathUtil.round(bs.fillLevel),
                    fillType          = g_fillTypeManager:getFillTypeNameByIndex(ftIdx) or "UNKNOWN",
                    fillTypeTitle     = FarmMonitor:fillTypeTitle(ftIdx),
                    fermentingPercent = bs.fermentingPercent or 0,
                    compactedPercent  = bs.compactedPercent or 0,
                    state             = stateStr,
                })
            end
        end

        -- Object Storage (vanilla pallets / bale storage)
        if placeable.spec_objectStorage ~= nil and (placeable.ownerFarmId == farmId or placeable.ownerFarmId == 0) then
            local contents = FarmMonitor.arr()
            for i, objInfo in ipairs(placeable.spec_objectStorage.objectInfos or {}) do
                local ftIdx, totalLevel, count = nil, 0, 0
                for _, obj in ipairs(objInfo.objects or {}) do
                    local thisFt, thisLevel
                    if obj.baleAttributes ~= nil then
                        thisFt    = obj.baleAttributes.fillType
                        thisLevel = obj.baleAttributes.fillLevel
                    elseif obj.baleObject ~= nil then
                        thisFt    = obj.baleObject.fillType
                        thisLevel = obj.baleObject.fillLevel
                    elseif obj.palletAttributes ~= nil then
                        thisFt    = obj.palletAttributes.fillType
                        thisLevel = obj.palletAttributes.fillLevel
                    end
                    if thisFt ~= nil and thisLevel ~= nil and thisLevel > 0 then
                        if ftIdx == nil then ftIdx = thisFt end
                        totalLevel = totalLevel + thisLevel
                        count      = count + 1
                    end
                end
                if count > 0 and ftIdx ~= nil then
                    table.insert(contents, {
                        fillType        = g_fillTypeManager:getFillTypeNameByIndex(ftIdx) or "UNKNOWN",
                        title           = FarmMonitor:fillTypeTitle(ftIdx),
                        level           = MathUtil.round(totalLevel),
                        count           = count,
                        objectInfoIndex = i,
                    })
                end
            end
            if #contents > 0 then
                table.insert(result, {
                    uniqueId = placeable:getUniqueId() or "",
                    name     = FarmMonitor:placeableName(placeable),
                    type     = "objectStorage",
                    contents = contents,
                })
            end
        end

        -- Object Storage Mod (e.g. bale storage mods)
        if placeable.spec_objectStorageMod ~= nil and (placeable.ownerFarmId == farmId or placeable.ownerFarmId == 0) then
            local os = placeable.spec_objectStorageMod.objectStorage
            if os ~= nil and os.storageAreasByFillType ~= nil then
                local byFillType = {}
                for ftIdx, areas in pairs(os.storageAreasByFillType) do
                    for _, area in pairs(areas) do
                        for _, obj in ipairs(area.objects or {}) do
                            if obj.fillLevel ~= nil and obj.fillLevel > 0 then
                                if byFillType[ftIdx] == nil then byFillType[ftIdx] = { level = 0, count = 0 } end
                                byFillType[ftIdx].level = byFillType[ftIdx].level + obj.fillLevel
                                byFillType[ftIdx].count = byFillType[ftIdx].count + 1
                            end
                        end
                    end
                end
                local contents = FarmMonitor.arr()
                for ftIdx, d in pairs(byFillType) do
                    table.insert(contents, {
                        fillType = g_fillTypeManager:getFillTypeNameByIndex(ftIdx) or "UNKNOWN",
                        title    = FarmMonitor:fillTypeTitle(ftIdx),
                        level    = MathUtil.round(d.level),
                        count    = d.count,
                    })
                end
                if #contents > 0 then
                    table.insert(result, {
                        uniqueId = placeable:getUniqueId() or "",
                        name     = FarmMonitor:placeableName(placeable),
                        type     = "objectStorageMod",
                        contents = contents,
                    })
                end
            end
        end
    end

    -- Loose Paletten: gruppiert nach nächstem eigenem Placeable (Radius 75m)
    local anchors = FarmMonitor:buildPlaceableAnchors(farmId)
    local RADIUS2 = 75 * 75
    local groups  = {}

    if g_currentMission.vehicleSystem ~= nil then
        for _, vehicle in ipairs(g_currentMission.vehicleSystem.vehicles or {}) do
            if vehicle.isPallet and (vehicle.ownerFarmId == farmId or vehicle.ownerFarmId == 0) then
                local spec = vehicle.spec_fillUnit
                if spec ~= nil and spec.fillUnits ~= nil and spec.fillUnits[1] ~= nil then
                    local fu = spec.fillUnits[1]
                    if fu.fillType ~= nil and fu.fillLevel ~= nil and fu.fillLevel > 0 then
                        local px, py, pz = getWorldTranslation(vehicle.rootNode)
                        local bestId, bestName = FarmMonitor:nearestAnchor(anchors, px, pz, RADIUS2)
                        if groups[bestId] == nil then
                            groups[bestId] = { name = bestName, byFillType = {}, sumX = 0, sumY = 0, sumZ = 0, palletCount = 0 }
                        end
                        groups[bestId].sumX = groups[bestId].sumX + px
                        groups[bestId].sumY = groups[bestId].sumY + py
                        groups[bestId].sumZ = groups[bestId].sumZ + pz
                        groups[bestId].palletCount = groups[bestId].palletCount + 1
                        local ftIdx = fu.fillType
                        if groups[bestId].byFillType[ftIdx] == nil then
                            groups[bestId].byFillType[ftIdx] = { level = 0, count = 0 }
                        end
                        groups[bestId].byFillType[ftIdx].level = groups[bestId].byFillType[ftIdx].level + fu.fillLevel
                        groups[bestId].byFillType[ftIdx].count = groups[bestId].byFillType[ftIdx].count + 1
                    end
                end
            end
        end
    end

    for groupId, group in pairs(groups) do
        local contents = FarmMonitor.arr()
        for ftIdx, d in pairs(group.byFillType) do
            table.insert(contents, {
                fillType = g_fillTypeManager:getFillTypeNameByIndex(ftIdx) or "UNKNOWN",
                title    = FarmMonitor:fillTypeTitle(ftIdx),
                level    = MathUtil.round(d.level),
                count    = d.count,
            })
        end
        if #contents > 0 then
            local n  = group.palletCount
            local cx = MathUtil.round(group.sumX / n * 100) / 100
            local cy = MathUtil.round(group.sumY / n * 100) / 100
            local cz = MathUtil.round(group.sumZ / n * 100) / 100
            table.insert(result, {
                uniqueId = "pallets_" .. groupId,
                name     = group.name,
                type     = "loosePallets",
                posX     = cx,
                posY     = cy,
                posZ     = cz,
                contents = contents,
            })
        end
    end

    return result
end

-- ---------------------------------------------------------------------------
-- PSC Pallet Info Cache (built once per session)
-- ---------------------------------------------------------------------------

function FarmMonitor:buildPalletInfoCache()
    FarmMonitor.palletInfoCache = {}
    local fillTypes = g_fillTypeManager.fillTypes or {}
    for _, ft in ipairs(fillTypes) do
        if ft ~= nil and ft.index ~= nil and ft.pallets ~= nil then
            -- Prefer VANILLA key; fall back to first available environment key.
            -- Store the actual key (not hardcoded "VANILLA") so ReceiveSpawnEvent
            -- can look up the correct filename via currentFillType.pallets[key].
            local palletKey  = "VANILLA"
            local palletFile = ft.pallets["VANILLA"]
            if palletFile == nil then
                for k, f in pairs(ft.pallets) do
                    palletKey  = k
                    palletFile = f
                    break
                end
            end
            if palletFile ~= nil then
                local ok, xmlFile = pcall(XMLFile.load, "PSC_PalletCache_" .. ft.index, palletFile, Vehicle.xmlSchema)
                if ok and xmlFile ~= nil then
                    local capacity = FillUnit.getCapacityFromXml(xmlFile)
                    local size     = StoreItemUtil.getSizeValues(palletFile, "vehicle", 0, {})
                    xmlFile:delete()
                    if capacity ~= nil and capacity > 0 then
                        FarmMonitor.palletInfoCache[ft.index] = {
                            capacity          = capacity,
                            width             = (size and size.width)  or 1,
                            height            = (size and size.height) or 1,
                            length            = (size and size.length) or 1,
                            customEnvironment = palletKey,
                        }
                    end
                end
            end
        end
    end
end

-- ---------------------------------------------------------------------------
-- Productions
-- ---------------------------------------------------------------------------

-- Values the industry report needs beside the production points: the game
-- clock factor, the direct-sell price factor, and what buying stations sell
-- at which price (FS25 field names confirmed at runtime).
function FarmMonitor:collectProductionsMeta()
    local meta = {
        timeAdjustment   = g_currentMission.environment ~= nil and g_currentMission.environment.timeAdjustment or nil,
        directSellFactor = ProductionPoint ~= nil and ProductionPoint.DIRECT_SELL_PRICE_FACTOR or nil,
        buyingStations   = FarmMonitor.arr(),
    }
    local storage = g_currentMission.storageSystem
    if storage == nil or BuyingStation == nil then return meta end
    local seen = {}
    for _, getter in ipairs({ "getLoadingStations", "getUnloadingStations" }) do
        local ok, stations = pcall(function() return storage[getter](storage) end)
        for _, station in pairs(ok and type(stations) == "table" and stations or {}) do
            if not seen[station] and type(station.isa) == "function" and station:isa(BuyingStation) then
                seen[station] = true
                local fillTypes = FarmMonitor.arr()
                for fillTypeIndex, provided in pairs(station.providedFillTypes or {}) do
                    local name = provided and g_fillTypeManager:getFillTypeNameByIndex(fillTypeIndex) or nil
                    local okPrice, price = pcall(function() return station:getEffectiveFillTypePrice(fillTypeIndex) end)
                    if name ~= nil and okPrice and type(price) == "number" then
                        table.insert(fillTypes, { fillType = name, pricePerLiter = price })
                    end
                end
                table.sort(fillTypes, function(a, b) return a.fillType < b.fillType end)
                local okName, stationName = pcall(function() return station:getName() end)
                table.insert(meta.buyingStations, { name = okName and tostring(stationName) or "", fillTypes = fillTypes })
            end
        end
    end
    return meta
end

function FarmMonitor:collectProductions()
    local result = FarmMonitor.arr()
    local farmId = g_currentMission:getFarmId()

    if g_currentMission.placeableSystem == nil then return result end

    for _, placeable in ipairs(g_currentMission.placeableSystem.placeables) do
        local spec = placeable.spec_productionPoint
        if spec ~= nil and spec.productionPoint ~= nil and placeable.ownerFarmId == farmId then
            local pp = spec.productionPoint
            -- Collect fillTypes needed by active/stopped chains via prod.inputs[n].type
            local activeInputFillTypes = {}
            for _, prod in ipairs(pp.productions) do
                if prod.status ~= ProductionPoint.PROD_STATUS.INACTIVE then
                    for _, input in ipairs(prod.inputs or {}) do
                        if input.type ~= nil then
                            activeInputFillTypes[input.type] = true
                        end
                    end
                end
            end

            -- Inputs: include entries with level=0 when needed by active chains
            local inputs = FarmMonitor.arr()
            if pp.inputFillTypeIds ~= nil then
                for fillTypeId, _ in pairs(pp.inputFillTypeIds) do
                    local level    = pp:getFillLevel(fillTypeId)
                    local capacity = pp:getCapacity(fillTypeId)
                    local needed   = activeInputFillTypes[fillTypeId] == true
                    if level > 0 or capacity > 0 or needed then
                        table.insert(inputs, FarmMonitor.obj(
                            "fillType", g_fillTypeManager:getFillTypeNameByIndex(fillTypeId) or "UNKNOWN",
                            "title",    FarmMonitor:fillTypeTitle(fillTypeId),
                            "level",    MathUtil.round(level),
                            "capacity", MathUtil.round(capacity),
                            "needed",   needed
                        ))
                    end
                end
            end

            -- Collect fillTypes produced by active/stopped chains
            local activeOutputFillTypes = {}
            for _, prod in ipairs(pp.productions) do
                if prod.status ~= ProductionPoint.PROD_STATUS.INACTIVE then
                    for _, output in ipairs(prod.outputs or {}) do
                        if output.type ~= nil then
                            activeOutputFillTypes[output.type] = true
                        end
                    end
                end
            end

            -- Outputs: show if level>0 OR produced by an active/stopped chain
            local outputs = FarmMonitor.arr()
            if pp.outputFillTypeIdsArray ~= nil then
                local hasPSC = g_modIsLoaded["FS25_ProductionStorageControl"]
                for _, fillTypeId in ipairs(pp.outputFillTypeIdsArray) do
                    local level    = pp:getFillLevel(fillTypeId)
                    local capacity = pp:getCapacity(fillTypeId)
                    local needed   = activeOutputFillTypes[fillTypeId] == true
                    if level > 0 or capacity > 0 or needed then
                        local mode = "keep"
                        local m = pp:getOutputDistributionMode(fillTypeId)
                        if m == ProductionPoint.OUTPUT_MODE.DIRECT_SELL then
                            mode = "sell"
                        elseif m == ProductionPoint.OUTPUT_MODE.AUTO_DELIVER then
                            mode = "deliver"
                        elseif hasPSC and m == ProductionPoint.OUTPUT_MODE.STORE then
                            mode = "store"
                        end
                        table.insert(outputs, FarmMonitor.obj(
                            "fillType",   g_fillTypeManager:getFillTypeNameByIndex(fillTypeId) or "UNKNOWN",
                            "title",      FarmMonitor:fillTypeTitle(fillTypeId),
                            "level",      MathUtil.round(level),
                            "capacity",   MathUtil.round(capacity),
                            "outputMode", mode,
                            "needed",     needed
                        ))
                    end
                end
            end

            -- PSC: annotate outputs with spawn options (vanilla pallets)
            if g_modIsLoaded["FS25_ProductionStorageControl"] and pp.palletSpawner ~= nil then
                if FarmMonitor.palletInfoCache == nil then FarmMonitor:buildPalletInfoCache() end
                local ftToPallet = pp.palletSpawner.fillTypeIdToPallet
                for _, output in ipairs(outputs) do
                    local ft = g_fillTypeManager:getFillTypeByName(output.fillType)
                    if ft ~= nil then
                        local spawnerSupports = ftToPallet ~= nil and ftToPallet[ft.index] ~= nil
                        local info = FarmMonitor.palletInfoCache[ft.index]
                        if spawnerSupports and info ~= nil and output.level > 0 then
                            local maxP = math.floor(output.level / info.capacity)
                            if (output.level - maxP * info.capacity) >= 1 then maxP = maxP + 1 end
                            output.spawnOptions = FarmMonitor.obj(
                                "capacity", info.capacity,
                                "max",      maxP
                            )
                            table.insert(output.__order, "spawnOptions")
                        end
                    end
                end
            end

            -- Production chains: only status info, no recipe details
            local chains = FarmMonitor.arr()
            for _, prod in ipairs(pp.productions) do
                local status = "unknown"
                local stopReason = nil
                if prod.status ~= nil then
                    if prod.status == ProductionPoint.PROD_STATUS.RUNNING then
                        status = "running"
                    elseif prod.status == ProductionPoint.PROD_STATUS.INACTIVE then
                        status = "inactive"
                    else
                        status = "stopped"
                        if prod.status == ProductionPoint.PROD_STATUS.MISSING_INPUTS then
                            stopReason = "missingInputs"
                        elseif prod.status == ProductionPoint.PROD_STATUS.NO_OUTPUT_SPACE then
                            stopReason = "noOutputSpace"
                        end
                    end
                end
                local chainInputs = FarmMonitor.arr()
                for _, input in ipairs(prod.inputs or {}) do
                    if input.type ~= nil then
                        table.insert(chainInputs, FarmMonitor.obj(
                            "fillType",       g_fillTypeManager:getFillTypeNameByIndex(input.type) or "UNKNOWN",
                            "title",          FarmMonitor:fillTypeTitle(input.type),
                            "amountPerCycle", input.amount or 0
                        ))
                    end
                end
                local chainOutputs = FarmMonitor.arr()
                for _, output in ipairs(prod.outputs or {}) do
                    if output.type ~= nil then
                        table.insert(chainOutputs, FarmMonitor.obj(
                            "fillType",       g_fillTypeManager:getFillTypeNameByIndex(output.type) or "UNKNOWN",
                            "title",          FarmMonitor:fillTypeTitle(output.type),
                            "amountPerCycle", output.amount or 0,
                            "sellDirectly",   output.sellDirectly == true or nil
                        ))
                    end
                end
                table.insert(chains, FarmMonitor.obj(
                    "id",             prod.id or "",
                    "name",           prod.name or "",
                    "status",         status,
                    "stopReason",     stopReason,
                    "cyclesPerMonth", MathUtil.round(prod.cyclesPerMonth or 0),
                    -- The game runs cyclesPerMinute * timeAdjustment cycles per game
                    -- minute (shared among active chains when sharedThroughputCapacity)
                    -- and charges costsPerActiveMinute per minute while enabled.
                    "cyclesPerMinute",      prod.cyclesPerMinute,
                    "costsPerActiveMinute", prod.costsPerActiveMinute,
                    "inputs",         chainInputs,
                    "outputs",        chainOutputs
                ))
            end

            table.insert(result, FarmMonitor.obj(
                "uniqueId",    placeable:getUniqueId() or "",
                "name",        pp:getName() or "",
                "sharedThroughputCapacity", pp.sharedThroughputCapacity,
                "inputs",      inputs,
                "outputs",     outputs,
                "productions", chains
            ))
        end
    end

    return result
end

-- ---------------------------------------------------------------------------
-- Animal husbandries
-- ---------------------------------------------------------------------------

function FarmMonitor:collectHusbandries()
    local result = FarmMonitor.arr()
    local farmId = g_currentMission:getFarmId()

    if g_currentMission.placeableSystem == nil then return result end

    for _, placeable in ipairs(g_currentMission.placeableSystem.placeables) do
        if placeable.spec_husbandry ~= nil and placeable.ownerFarmId == farmId then
            local entry = {
                uniqueId    = placeable:getUniqueId() or "",
                name        = FarmMonitor:placeableName(placeable),
                animalType  = FarmMonitor:getAnimalType(placeable),
                numAnimals  = FarmMonitor:countAnimals(placeable),
                maxAnimals  = FarmMonitor:maxAnimals(placeable),
                food        = FarmMonitor:getFoodInfo(placeable),
                foodTotal   = FarmMonitor:getFoodTotal(placeable),
                water       = FarmMonitor:getWaterInfo(placeable),
                straw       = FarmMonitor:getStrawInfo(placeable),
                health      = FarmMonitor:getHealthInfo(placeable),
                outputs     = FarmMonitor.arr(),
                rates       = FarmMonitor:getHusbandryRates(placeable),
                clusters    = FarmMonitor:getHusbandryClusters(placeable),
                robotStock  = FarmMonitor:getFeedingRobotStock(placeable),
                robotRecipe = FarmMonitor:getFeedingRobotRecipe(placeable),
            }

            -- Husbandry output storage (milk, eggs, wool, manure, …)
            -- Iterate all fill types via official API to catch outputs with level=0.
            -- Exclude STRAW (bedding input) and WATER (drinking input).
            if placeable.getHusbandryCapacity ~= nil then
                for _, ft in ipairs(g_fillTypeManager.fillTypes or {}) do
                    if ft ~= nil and ft.index ~= nil then
                        local ftName = ft.name or "UNKNOWN"
                        if ftName ~= "STRAW" and ftName ~= "WATER" then
                            local capacity = placeable:getHusbandryCapacity(ft.index)
                            if capacity > 0 then
                                local level = placeable:getHusbandryFillLevel(ft.index)
                                table.insert(entry.outputs, {
                                    fillType = ftName,
                                    title    = ft.title or ftName,
                                    level    = MathUtil.round(level),
                                    capacity = MathUtil.round(capacity),
                                })
                            end
                        end
                    end
                end
            end

            table.insert(result, entry)
        end
    end

    return result
end

-- ---------------------------------------------------------------------------
-- Goods (aggregated fill levels + prices across all storage sources)
-- ---------------------------------------------------------------------------

-- Selling stations shown in the goods view: not hidden from the prices menu
-- and not the player's own (a production point or other placeable of the
-- farm can carry a sell trigger, which is no market for its owner).
function FarmMonitor:collectSellingStations()
    local stations = {}
    if g_currentMission.storageSystem == nil then return stations end
    local farmId = g_currentMission:getFarmId()
    for _, station in pairs(g_currentMission.storageSystem:getUnloadingStations() or {}) do
        if station:isa(SellingStation) and not station.hideFromPricesMenu then
            local owner = station.ownerFarmId
            if owner == nil and station.owningPlaceable ~= nil then
                owner = station.owningPlaceable.ownerFarmId
            end
            if owner ~= farmId then
                table.insert(stations, station)
            end
        end
    end
    return stations
end

-- Trend of a fill type's price at a selling station.
function FarmMonitor.stationTrend(station, ftIdx)
    local t = station:getCurrentPricingTrend(ftIdx)
    if Utils.isBitSet(t, SellingStation.PRICE_GREAT_DEMAND) then return "GREAT_DEMAND" end
    if Utils.isBitSet(t, SellingStation.PRICE_CLIMBING) then return "CLIMBING" end
    if Utils.isBitSet(t, SellingStation.PRICE_FALLING) then return "FALLING" end
    return "STABLE"
end

-- Highest price of a fill type over the 12 periods, with the economic
-- difficulty factor that getEffectiveFillTypePrice includes; and its period.
function FarmMonitor.fillTypeMaxPrice(ft, priceMult)
    local maxPrice, bestPeriod = 0, 1
    if ft.economy ~= nil and ft.economy.factors ~= nil and ft.pricePerLiter ~= nil then
        for period = SeasonPeriod.EARLY_SPRING, SeasonPeriod.LATE_WINTER do
            local p = ft.pricePerLiter * (ft.economy.factors[period] or 1.0) * priceMult
            if p > maxPrice then maxPrice, bestPeriod = p, period end
        end
    end
    return maxPrice, bestPeriod
end

-- Places (spec: docs/specs/2026-11-29-place-sheets-design.md): per placeable,
-- what its selling station accepts (every fill type, price, yearly maximum,
-- trend), what its buying station provides, whether it is for sale, and for a
-- production point, whoever owns it, the recipes it makes.
function FarmMonitor:collectPlaces()
    local farmId = g_currentMission:getFarmId()
    local priceMult = EconomyManager.getPriceMultiplier()
    local list, byKey = FarmMonitor.arr(), {}
    local function entry(placeable, station)
        local key = placeable ~= nil and placeable.uniqueId or ("station:" .. tostring(station:getName()))
        if byKey[key] == nil then
            local okName, name = pcall(function() return placeable ~= nil and placeable:getName() or station:getName() end)
            byKey[key] = { uniqueId = placeable ~= nil and tostring(placeable.uniqueId) or nil,
                name = okName and tostring(name) or "", sells = FarmMonitor.arr(), buys = FarmMonitor.arr() }
            list[#list + 1] = byKey[key]
        end
        return byKey[key]
    end
    for _, station in ipairs(FarmMonitor:collectSellingStations()) do
        local e = entry(station.owningPlaceable, station)
        for ftIdx, accepted in pairs(station.acceptedFillTypes or {}) do
            local ft = accepted and g_fillTypeManager:getFillTypeByIndex(ftIdx) or nil
            local ok, price = pcall(function() return station:getEffectiveFillTypePrice(ftIdx) end)
            if ft ~= nil and ok and type(price) == "number" then
                local maxPrice = FarmMonitor.fillTypeMaxPrice(ft, priceMult)
                table.insert(e.sells, { fillType = ft.name, price = MathUtil.round(price * 10000) / 10000,
                    maxPrice = MathUtil.round(maxPrice * 10000) / 10000, trend = FarmMonitor.stationTrend(station, ftIdx) })
            end
        end
        table.sort(e.sells, function(a, b) return a.fillType < b.fillType end)
    end
    local storage, seen = g_currentMission.storageSystem, {}
    if storage ~= nil and BuyingStation ~= nil then
        for _, getter in ipairs({ "getLoadingStations", "getUnloadingStations" }) do
            local ok, stations = pcall(function() return storage[getter](storage) end)
            for _, station in pairs(ok and type(stations) == "table" and stations or {}) do
                if not seen[station] and type(station.isa) == "function" and station:isa(BuyingStation) then
                    seen[station] = true
                    local e = entry(station.owningPlaceable, station)
                    for ftIdx, provided in pairs(station.providedFillTypes or {}) do
                        local name = provided and g_fillTypeManager:getFillTypeNameByIndex(ftIdx) or nil
                        local okP, price = pcall(function() return station:getEffectiveFillTypePrice(ftIdx) end)
                        if name ~= nil and okP and type(price) == "number" then
                            table.insert(e.buys, { fillType = name, price = MathUtil.round(price * 10000) / 10000 })
                        end
                    end
                    table.sort(e.buys, function(a, b) return a.fillType < b.fillType end)
                end
            end
        end
    end
    -- Production points: for sale when nobody owns them (getPrice not
    -- confirmed at runtime), else the player's or another farm's.
    for _, placeable in pairs(g_currentMission.placeableSystem ~= nil and g_currentMission.placeableSystem.placeables or {}) do
        if placeable.spec_productionPoint ~= nil and placeable.uniqueId ~= nil then
            local okP, price = pcall(function() return placeable:getPrice() end)
            local owner = placeable.ownerFarmId or 0
            local status = owner == farmId and "own" or (owner == AccessHandler.EVERYONE and "forSale" or "other")
            local key = placeable.uniqueId
            if byKey[key] == nil then
                local okName, name = pcall(function() return placeable:getName() end)
                byKey[key] = { uniqueId = tostring(key), name = okName and tostring(name) or "", sells = FarmMonitor.arr(), buys = FarmMonitor.arr() }
                list[#list + 1] = byKey[key]
            end
            byKey[key].sale = { status = status, price = okP and type(price) == "number" and MathUtil.round(price) or nil }
            -- What it makes: each recipe, inputs to outputs per cycle.
            local pp = placeable.spec_productionPoint.productionPoint
            local recipes = FarmMonitor.arr()
            local function items(list)
                local out = FarmMonitor.arr()
                for _, it in ipairs(list or {}) do
                    local name = it.type ~= nil and g_fillTypeManager:getFillTypeNameByIndex(it.type) or nil
                    if name ~= nil then table.insert(out, { fillType = name, amount = it.amount or 0 }) end
                end
                return out
            end
            for _, prod in ipairs(pp ~= nil and pp.productions or {}) do
                table.insert(recipes, { name = prod.name or prod.id or "", cyclesPerMonth = MathUtil.round(prod.cyclesPerMonth or 0),
                    inputs = items(prod.inputs), outputs = items(prod.outputs) })
            end
            if #recipes > 0 then byKey[key].recipes = recipes end
        end
    end
    return list
end

function FarmMonitor:exportPlaces()
    local ok, err = pcall(function()
        FarmMonitor:writeJSON(FarmMonitor.paths.places, FarmMonitor.obj(
            "savegameId", FarmMonitor.savegameId,
            "places",     FarmMonitor:collectPlaces()
        ))
    end)
    if not ok then print("[FarmMonitor] ERROR writing places.json: " .. tostring(err)) end
end

function FarmMonitor:collectGoods()
    local farmId = g_currentMission:getFarmId()
    local totals    = {}   -- fillTypeIndex -> total liters
    local locations = {}   -- fillTypeIndex -> { locationName -> liters }
    local seenBaleIds = {}
    local produced  = {}   -- fill types the farm produces: kept even at 0

    local function addAmount(fillTypeIndex, amount, locationId, locationName)
        if fillTypeIndex == nil or amount == nil or amount <= 0 then return end
        totals[fillTypeIndex] = (totals[fillTypeIndex] or 0) + amount
        if locationId ~= nil then
            if locations[fillTypeIndex] == nil then locations[fillTypeIndex] = {} end
            local loc = locations[fillTypeIndex][locationId]
            if loc == nil then
                locations[fillTypeIndex][locationId] = { name = locationName or locationId, liters = amount }
            else
                loc.liters = loc.liters + amount
            end
        end
    end

    if g_currentMission.placeableSystem then
        for _, placeable in ipairs(g_currentMission.placeableSystem.placeables) do
            local ownedByFarm = (placeable.ownerFarmId == farmId or placeable.ownerFarmId == 0)
            local locId   = tostring(placeable:getUniqueId() or "")
            local locName = FarmMonitor:placeableName(placeable)

            -- Silos
            if placeable.spec_silo ~= nil and ownedByFarm then
                for _, storage in ipairs(placeable.spec_silo.storages or {}) do
                    if storage.ownerFarmId == farmId or storage.ownerFarmId == 0 then
                        for ftIdx, level in pairs(storage.fillLevels or {}) do
                            addAmount(ftIdx, level, locId, locName)
                        end
                    end
                end
            end

            -- Silo extensions
            if placeable.spec_siloExtension ~= nil then
                local storage = placeable.spec_siloExtension.storage
                if storage ~= nil and (storage.ownerFarmId == farmId or storage.ownerFarmId == 0) then
                    for ftIdx, level in pairs(storage.fillLevels or {}) do
                        addAmount(ftIdx, level, locId, locName)
                    end
                end
            end

            -- Husbandry output storage (only accepted output fill types)
            if placeable.spec_husbandry ~= nil and ownedByFarm then
                local spec    = placeable.spec_husbandry
                local storage = spec.storage
                if storage ~= nil and storage.fillLevels ~= nil then
                    for ftIdx, level in pairs(storage.fillLevels) do
                        local supported = spec.loadingStation == nil
                            or spec.loadingStation.supportedFillTypes == nil
                            or spec.loadingStation.supportedFillTypes[ftIdx]
                        if supported then
                            addAmount(ftIdx, level, locId, locName)
                            if placeable.ownerFarmId == farmId then produced[ftIdx] = true end
                        end
                    end
                end
            end

            -- Productions (outputs only — inputs are consumed goods, not freely sellable)
            if placeable.spec_productionPoint ~= nil and placeable.ownerFarmId == farmId then
                local pp = placeable.spec_productionPoint.productionPoint
                if pp ~= nil then
                    local hasPSC = g_modIsLoaded["FS25_ProductionStorageControl"]
                    for _, ftIdx in ipairs(pp.outputFillTypeIdsArray or {}) do
                        produced[ftIdx] = true
                        addAmount(ftIdx, pp:getFillLevel(ftIdx), locId, locName)
                        -- Annotate with production output metadata for Waren-View
                        if locations[ftIdx] ~= nil and locations[ftIdx][locId] ~= nil then
                            local m = pp:getOutputDistributionMode(ftIdx)
                            local mode = "keep"
                            if m == ProductionPoint.OUTPUT_MODE.DIRECT_SELL then mode = "sell"
                            elseif m == ProductionPoint.OUTPUT_MODE.AUTO_DELIVER then mode = "deliver"
                            elseif hasPSC and m == ProductionPoint.OUTPUT_MODE.STORE then mode = "store"
                            end
                            local loc = locations[ftIdx][locId]
                            loc.sourceType   = "production"
                            loc.ppUniqueId   = locId
                            loc.fillTypeName = g_fillTypeManager:getFillTypeNameByIndex(ftIdx) or "UNKNOWN"
                            loc.outputMode   = mode
                        end
                    end
                end
            end

            -- Bunker silos
            if placeable.spec_bunkerSilo ~= nil and ownedByFarm then
                local bs = placeable.spec_bunkerSilo.bunkerSilo
                if bs ~= nil and bs.fillLevel ~= nil and bs.fillLevel > 0 then
                    local ftIdx = bs.inputFillType
                    if bs.state == BunkerSilo.STATE_DRAIN or bs.state == BunkerSilo.STATE_FERMENTED then
                        ftIdx = bs.outputFillType
                    end
                    addAmount(ftIdx, bs.fillLevel, locId, locName)
                end
            end

            -- Giants Object Storage (vanilla pallets/bale storage)
            if placeable.spec_objectStorage ~= nil and ownedByFarm then
                for _, objInfo in ipairs(placeable.spec_objectStorage.objectInfos or {}) do
                    for _, obj in ipairs(objInfo.objects or {}) do
                        if obj.baleAttributes ~= nil then
                            if obj.baleAttributes.uniqueId then seenBaleIds[obj.baleAttributes.uniqueId] = true end
                            addAmount(obj.baleAttributes.fillType, obj.baleAttributes.fillLevel, locId, locName)
                        elseif obj.baleObject ~= nil then
                            if obj.baleObject.uniqueId then seenBaleIds[obj.baleObject.uniqueId] = true end
                            addAmount(obj.baleObject.fillType, obj.baleObject.fillLevel, locId, locName)
                        elseif obj.palletAttributes ~= nil then
                            addAmount(obj.palletAttributes.fillType, obj.palletAttributes.fillLevel, locId, locName)
                        end
                    end
                end
            end

            -- Object Storage Mod (e.g. bale storage mods)
            if placeable.spec_objectStorageMod ~= nil and ownedByFarm then
                local os = placeable.spec_objectStorageMod.objectStorage
                if os ~= nil and os.storageAreasByFillType ~= nil then
                    for ftIdx, areas in pairs(os.storageAreasByFillType) do
                        for _, area in pairs(areas) do
                            for _, obj in ipairs(area.objects or {}) do
                                addAmount(ftIdx, obj.fillLevel, locId, locName)
                            end
                        end
                    end
                end
            end

            -- Manure heap
            if placeable.spec_manureHeap ~= nil and ownedByFarm then
                local heap = placeable.spec_manureHeap.manureHeap
                if heap ~= nil then
                    for ftIdx, level in pairs(heap.fillLevels or {}) do
                        addAmount(ftIdx, level, locId, locName)
                    end
                end
            end

            -- Beehive pallet spawner (pending liters)
            if placeable.spec_beehivePalletSpawner ~= nil and ownedByFarm then
                local spec = placeable.spec_beehivePalletSpawner
                addAmount(spec.fillType, spec.pendingLiters, locId, locName)
            end
        end
    end

    -- Loose pallets & shipping containers — gruppiert nach nächstem Placeable
    if g_currentMission.vehicleSystem ~= nil then
        local anchors = FarmMonitor:buildPlaceableAnchors(farmId)
        local RADIUS2 = 75 * 75
        for _, vehicle in ipairs(g_currentMission.vehicleSystem.vehicles or {}) do
            if vehicle.isPallet and (vehicle.ownerFarmId == farmId or vehicle.ownerFarmId == 0) then
                local spec = vehicle.spec_fillUnit
                if spec ~= nil and spec.fillUnits ~= nil and spec.fillUnits[1] ~= nil then
                    local fu = spec.fillUnits[1]
                    if fu.fillType ~= nil and fu.fillLevel ~= nil and fu.fillLevel > 0 then
                        local px, _, pz = getWorldTranslation(vehicle.rootNode)
                        local bestId, bestName = FarmMonitor:nearestAnchor(anchors, px, pz, RADIUS2)
                        addAmount(fu.fillType, fu.fillLevel, "pallets_" .. bestId, "Paletten: " .. bestName)
                    end
                end
            end
        end
    end

    -- What the player's vehicles carry (a milk tanker, a trailer of grain, a
    -- combine's tank): a good like any other, its source the vehicle. The
    -- vehicle's own consumables (fuel, AdBlue, power, methane, air) and any
    -- fill unit its motor consumes are not goods.
    local OWN_SUPPLIES = { DIESEL = true, DEF = true, ELECTRICCHARGE = true, METHANE = true, AIR = true }
    if g_currentMission.vehicleSystem ~= nil then
        for _, vehicle in ipairs(g_currentMission.vehicleSystem.vehicles or {}) do
            pcall(function()
                if vehicle.isPallet or vehicle.ownerFarmId ~= farmId or vehicle.spec_fillUnit == nil then return end
                local consumers = vehicle.spec_motorized ~= nil and vehicle.spec_motorized.consumersByFillType or {}
                local vid = "vehicle_" .. tostring(vehicle.rootNode)
                local okName, vname = pcall(function() return vehicle:getFullName() end)
                for _, unit in ipairs(vehicle.spec_fillUnit.fillUnits or {}) do
                    local ftIdx = unit.fillType
                    local name = ftIdx ~= nil and g_fillTypeManager:getFillTypeNameByIndex(ftIdx) or nil
                    if name ~= nil and not OWN_SUPPLIES[name] and consumers[ftIdx] == nil and (unit.fillLevel or 0) > 0 then
                        addAmount(ftIdx, unit.fillLevel, vid, okName and tostring(vname) or "?")
                        local loc = locations[ftIdx][vid]
                        loc.sourceType, loc.vehicleId = "vehicle", tostring(vehicle.rootNode)
                    end
                end
            end)
        end
    end

    -- Loose bales (deduplicated against Object Storage)
    if g_currentMission.itemSystem ~= nil then
        for _, item in ipairs(g_currentMission.itemSystem.itemsToSave or {}) do
            local bale = item.item
            if bale ~= nil and bale.isa ~= nil and bale:isa(Bale) then
                if bale.ownerFarmId == farmId or bale.ownerFarmId == 0 then
                    if bale.uniqueId == nil or not seenBaleIds[bale.uniqueId] then
                        addAmount(bale.fillType, bale.fillLevel, "Loose Bales")
                    end
                end
            end
        end
    end

    local stations = FarmMonitor:collectSellingStations()

    -- Economic difficulty multiplier — same factor used by getEffectiveFillTypePrice internally
    -- EconomyManager.getPriceMultiplier() is a static call (matches TSStockCheck usage)
    local priceMult = EconomyManager.getPriceMultiplier()

    -- Build result: one entry per fill type with totals + price data
    local result = FarmMonitor.arr()

    for ftIdx in pairs(produced) do totals[ftIdx] = totals[ftIdx] or 0 end
    for ftIdx, totalLevel in pairs(totals) do
        if totalLevel > 0 or produced[ftIdx] then
            local ft = g_fillTypeManager:getFillTypeByIndex(ftIdx)
            if ft ~= nil then
                -- All selling stations that accept this fill type
                local sellingStationEntries = FarmMonitor.arr()
                for _, station in ipairs(stations) do
                    if station.acceptedFillTypes and station.acceptedFillTypes[ftIdx] then
                        local price = station:getEffectiveFillTypePrice(ftIdx)
                        local trend = FarmMonitor.stationTrend(station, ftIdx)
                        table.insert(sellingStationEntries, FarmMonitor.obj(
                            "name",  station:getName() or "",
                            "price", MathUtil.round(price * 10000) / 10000,
                            "value", MathUtil.round(totalLevel * price),
                            "trend", trend
                        ))
                    end
                end
                table.sort(sellingStationEntries, function(a, b) return (a.price or 0) > (b.price or 0) end)

                -- Max theoretical price over all 12 season periods
                -- Apply priceMult (economic difficulty) so maxPrice is comparable to
                -- getEffectiveFillTypePrice() which already includes this factor.
                local maxPrice, bestPeriod = FarmMonitor.fillTypeMaxPrice(ft, priceMult)

                -- Storage locations for this fill type
                local storageLocationEntries = FarmMonitor.arr()
                if locations[ftIdx] ~= nil then
                    for locId, loc in pairs(locations[ftIdx]) do
                        local entry
                        if loc.sourceType == "production" then
                            entry = FarmMonitor.obj(
                                "uniqueId",   locId,
                                "name",       loc.name,
                                "liters",     MathUtil.round(loc.liters),
                                "sourceType", loc.sourceType,
                                "ppUniqueId", loc.ppUniqueId,
                                "fillType",   loc.fillTypeName,
                                "outputMode", loc.outputMode
                            )
                        elseif loc.sourceType == "vehicle" then
                            entry = FarmMonitor.obj(
                                "uniqueId",   locId,
                                "name",       loc.name,
                                "liters",     MathUtil.round(loc.liters),
                                "sourceType", "vehicle",
                                "vehicleId",  loc.vehicleId
                            )
                        else
                            entry = FarmMonitor.obj(
                                "uniqueId", locId,
                                "name",     loc.name,
                                "liters",   MathUtil.round(loc.liters)
                            )
                        end
                        table.insert(storageLocationEntries, entry)
                    end
                    table.sort(storageLocationEntries, function(a, b) return (a.liters or 0) > (b.liters or 0) end)
                end

                table.insert(result, FarmMonitor.obj(
                    "fillType",        ft.name,
                    "title",           ft.title or ft.name,
                    "totalLiters",     MathUtil.round(totalLevel),
                    "maxPrice",        MathUtil.round(maxPrice * 10000) / 10000,
                    "maxValue",        MathUtil.round(totalLevel * maxPrice),
                    "bestPeriod",      bestPeriod,
                    "storageLocations", storageLocationEntries,
                    "sellingStations", sellingStationEntries
                ))
            end
        end
    end

    table.sort(result, function(a, b) return (a.maxValue or 0) > (b.maxValue or 0) end)
    return result
end

-- ---------------------------------------------------------------------------
-- Fields  (density-map approach, based on FS25_FarmlandOverview by Fetty42)
-- ---------------------------------------------------------------------------

local function buildFieldSoilSamplers()
    local mission = g_currentMission
    if mission == nil or mission.fieldGroundSystem == nil or FieldDensityMap == nil then
        return nil
    end

    local fgs  = mission.fieldGroundSystem
    local layers = {
        mulch  = FieldDensityMap.STUBBLE_SHRED_LEVEL,
        plow   = FieldDensityMap.PLOW_LEVEL,
        roll   = FieldDensityMap.ROLLER_LEVEL,
        spray  = FieldDensityMap.SPRAY_LEVEL,
        lime   = FieldDensityMap.LIME_LEVEL,
    }

    local samplers = {}
    for key, layerId in pairs(layers) do
        local mapId, firstCh, numCh = fgs:getDensityMapData(layerId)
        if mapId ~= nil then
            local modifier = DensityMapModifier.new(mapId, firstCh, numCh, g_terrainNode)
            local filter   = DensityMapFilter.new(modifier)
            local maxVal   = nil
            if fgs.getMaxValue ~= nil then
                maxVal = fgs:getMaxValue(layerId)
            end
            samplers[key] = { modifier = modifier, filter = filter, maxValue = maxVal }
        end
    end

    if mission.weedSystem ~= nil and mission.weedSystem.getDensityMapData ~= nil then
        local ok, mapId, firstCh, numCh = pcall(function()
            return mission.weedSystem:getDensityMapData()
        end)
        if ok and mapId ~= nil then
            local modifier = DensityMapModifier.new(mapId, firstCh, numCh, g_terrainNode)
            samplers.weed = { modifier = modifier, filter = DensityMapFilter.new(modifier), maxValue = 9 }
        end
    end

    if mission.stoneSystem ~= nil and mission.stoneSystem.getDensityMapData ~= nil then
        local ok, mapId, firstCh, numCh = pcall(function()
            return mission.stoneSystem:getDensityMapData()
        end)
        if ok and mapId ~= nil then
            local modifier = DensityMapModifier.new(mapId, firstCh, numCh, g_terrainNode)
            samplers.stone = { modifier = modifier, filter = DensityMapFilter.new(modifier) }
        end
    end

    local gok, ground = pcall(FarmMonitor.buildGroundSampler, fgs)
    if gok then samplers.ground = ground end

    return samplers
end

local function applyPolygon(field, modifier)
    local poly = field:getDensityMapPolygon()
    if poly == nil then return false end
    poly:applyToModifier(modifier)
    return true
end

local function areaForValue(modifier, filter, value)
    filter:setValueCompareParams(DensityValueCompareType.EQUAL, value)
    local _, area, total = modifier:executeGet(filter)
    return area or 0, total or 0
end

local function pct(area, total)
    if total == nil or total <= 0 then return 0 end
    return (area / total) * 100
end

-- Stone picking follows the ground type (FS22 FSDensityMapUtil.updateStonePickerArea,
-- called the same way by FS25's StonePicker.lua): stone levels 2-4 are picked
-- only on these four ground types. Sown ground, rolled seedbed, crops and
-- grass keep their stones (field 53, 2026-11-29: grass full of stones, 184 kg).
FarmMonitor.STONE_PICK_GROUNDS  = { "STUBBLE_TILLAGE", "CULTIVATED", "SEEDBED", "PLOWED" }
FarmMonitor.STONE_GRASS_GROUNDS = { "GRASS", "GRASS_CUT" }

-- The density-map values of ground type names, or nil when one is unknown.
local function groundValues(fgs, names)
    local values = {}
    for _, name in ipairs(names) do
        local t = FieldGroundType[name]
        if t == nil then return nil end
        local v = t
        if fgs.getFieldGroundValue ~= nil then
            local ok, r = pcall(fgs.getFieldGroundValue, fgs, t)
            if not ok or r == nil then return nil end
            v = r
        end
        values[#values + 1] = v
    end
    return values
end

-- The ground type map, as a filter, with the values the stone picker accepts
-- and the grass values. nil when the game lacks the ground type API.
function FarmMonitor.buildGroundSampler(fgs)
    if fgs == nil or FieldGroundType == nil or FieldDensityMap == nil or FieldDensityMap.GROUND_TYPE == nil then
        return nil
    end
    local mapId, firstCh, numCh = fgs:getDensityMapData(FieldDensityMap.GROUND_TYPE)
    if mapId == nil then return nil end
    local pick, grass = groundValues(fgs, FarmMonitor.STONE_PICK_GROUNDS), groundValues(fgs, FarmMonitor.STONE_GRASS_GROUNDS)
    if pick == nil or grass == nil then return nil end
    local modifier = DensityMapModifier.new(mapId, firstCh, numCh, g_terrainNode)
    return { filter = DensityMapFilter.new(modifier), pick = pick, grass = grass }
end

-- Share of the field (%) with stone levels 2-4 on one of the ground values.
local function stoneShareOn(field, stone, ground, values)
    local m = stone.modifier
    if not applyPolygon(field, m) then return nil end
    local area, total = 0, 0
    for _, g in ipairs(values) do
        ground.filter:setValueCompareParams(DensityValueCompareType.EQUAL, g)
        for level = 2, 4 do
            stone.filter:setValueCompareParams(DensityValueCompareType.EQUAL, level)
            local _, a, tot = m:executeGet(stone.filter, ground.filter)
            area, total = area + (a or 0), tot or total
        end
    end
    return pct(area, total)
end

-- Stones a picker can pick now, and stones under grass, as % of the field
-- (as stonePct). nil, nil when the ground type is unknown.
function FarmMonitor.stonePickShares(field, samplers)
    local stone, ground = samplers.stone, samplers.ground
    if stone == nil or ground == nil then return nil, nil end
    local ok, pick, grass = pcall(function()
        return stoneShareOn(field, stone, ground, ground.pick), stoneShareOn(field, stone, ground, ground.grass)
    end)
    if not ok then return nil, nil end
    return pick, grass
end

local function computeSoilStatus(field, samplers)
    if field == nil or samplers == nil then return {} end
    local s = {}

    -- Mulch: 0/1 binary; report % covered
    if samplers.mulch then
        local m, f = samplers.mulch.modifier, samplers.mulch.filter
        if applyPolygon(field, m) then
            local a, tot = areaForValue(m, f, 1)
            s.mulchPct = pct(a, tot)
        end
    end

    -- Plow: 0/1 binary
    if samplers.plow then
        local m, f = samplers.plow.modifier, samplers.plow.filter
        if applyPolygon(field, m) then
            local a, tot = areaForValue(m, f, 1)
            s.plowPct = pct(a, tot)
        end
    end

    -- Roll: 0/1 (value=1 means "needs rolling" → invert: rolled = low coverage)
    if samplers.roll then
        local m, f = samplers.roll.modifier, samplers.roll.filter
        if applyPolygon(field, m) then
            local a, tot = areaForValue(m, f, 1)
            s.needsRollingPct = pct(a, tot)
        end
    end

    -- Fertilizer (0/1/2): gating with 90% threshold
    if samplers.spray then
        local m, f   = samplers.spray.modifier, samplers.spray.filter
        local maxVal = samplers.spray.maxValue or 2
        if applyPolygon(field, m) then
            local a2, tot = areaForValue(m, f, math.min(2, maxVal))
            local a1, _   = areaForValue(m, f, math.min(1, maxVal))
            local p2 = pct(a2, tot)
            local p1 = pct(a1, tot)
            if maxVal >= 2 and p2 >= 90 then
                s.fertPct = 100
            elseif maxVal >= 2 and p2 > 0 then
                local a0 = math.max(0, tot - a1 - a2)
                s.fertPct = (a1 >= a0) and 50 or 0
            else
                s.fertPct = (p1 >= 90) and 50 or 0
            end
        end
    end

    -- Lime (0/1/2/3): multi-step with 90% gating on top value
    if samplers.lime then
        local m, f   = samplers.lime.modifier, samplers.lime.filter
        local maxVal = samplers.lime.maxValue or 3
        if applyPolygon(field, m) then
            local a3, tot = areaForValue(m, f, math.min(3, maxVal))
            local a2, _   = areaForValue(m, f, math.min(2, maxVal))
            local a1, _   = areaForValue(m, f, math.min(1, maxVal))
            local p3 = pct(a3, tot)
            if maxVal >= 3 and p3 >= 90 then
                s.limePct = 100
            else
                local a0 = math.max(0, tot - a1 - a2 - a3)
                if a2 >= a1 and a2 >= a0 then
                    s.limePct = 66.7
                elseif a1 >= a0 then
                    s.limePct = 33.3
                else
                    s.limePct = 0
                end
            end
        end
    end

    -- Weeds: penalizing if values 3/4/5 cover ≥ 10%
    if samplers.weed then
        local m, f = samplers.weed.modifier, samplers.weed.filter
        if applyPolygon(field, m) then
            local a3, tot = areaForValue(m, f, 3)
            local a4, _   = areaForValue(m, f, 4)
            local a5, _   = areaForValue(m, f, 5)
            s.weedPct = pct(a3 + a4 + a5, tot)
        end
    end

    -- Stones: any coverage > 0.1%
    if samplers.stone then
        local m, f = samplers.stone.modifier, samplers.stone.filter
        if applyPolygon(field, m) then
            local a2, tot = areaForValue(m, f, 2)
            local a3, _   = areaForValue(m, f, 3)
            local a4, _   = areaForValue(m, f, 4)
            s.stonePct = pct(a2 + a3 + a4, tot)
        end
        if (s.stonePct or 0) > 0 then
            s.stonePickablePct, s.stoneGrassPct = FarmMonitor.stonePickShares(field, samplers)
        end
    end

    return s
end

-- ---------------------------------------------------------------------------
-- Field metadata  (written once per session — density-map max values)
-- ---------------------------------------------------------------------------

function FarmMonitor:exportFieldMeta()
    local ok, err = pcall(function()
        local mission = g_currentMission
        if mission == nil or mission.fieldGroundSystem == nil or FieldDensityMap == nil then return end
        local fgs = mission.fieldGroundSystem

        local sprayMax = 2
        local limeMax  = 3
        local plowMax  = 1
        local mulchMax = 1
        if fgs.getMaxValue ~= nil then
            sprayMax = fgs:getMaxValue(FieldDensityMap.SPRAY_LEVEL)         or sprayMax
            limeMax  = fgs:getMaxValue(FieldDensityMap.LIME_LEVEL)          or limeMax
            plowMax  = fgs:getMaxValue(FieldDensityMap.PLOW_LEVEL)          or plowMax
            mulchMax = fgs:getMaxValue(FieldDensityMap.STUBBLE_SHRED_LEVEL) or mulchMax
        end

        -- Weed: derive max value from number of density-map channels (2^numCh - 1)
        local weedMax = 15
        if mission.weedSystem ~= nil and mission.weedSystem.getDensityMapData ~= nil then
            local wok, _, _, numCh = pcall(function() return mission.weedSystem:getDensityMapData() end)
            if wok and numCh ~= nil and numCh > 0 then
                weedMax = math.pow(2, numCh) - 1
            end
        end

        FarmMonitor:writeJSON(FarmMonitor.paths.fieldMeta, FarmMonitor.obj(
            "savegameId",           FarmMonitor.savegameId,
            "sprayLevelMax",        sprayMax,
            "limeLevelMax",         limeMax,
            "plowLevelMax",         plowMax,
            "stubbleShredLevelMax", mulchMax,
            "weedStateMax",         weedMax,
            "stoneLevelMax",        4
        ))
    end)
    if not ok then
        print("[FarmMonitor] ERROR writing fieldMeta.json: " .. tostring(err))
    end
end

function FarmMonitor:collectAndSaveFields()
    local ok, err = pcall(function()
        local ts     = getDate("%Y-%m-%dT%H:%M:%S")
        local farmId = g_currentMission:getFarmId()
        FarmMonitor:writeJSON(FarmMonitor.paths.fields, FarmMonitor.obj(
            "timestamp",  ts,
            "farmId",     farmId,
            "savegame",   FarmMonitor.savegameName,
            "savegameId", FarmMonitor.savegameId,
            "fields",     FarmMonitor:collectFields(),
            "playerMadeFields", FarmMonitor:collectPlayerMadeFields()
        ))
    end)
    if not ok then
        print("[FarmMonitor] ERROR during field collect: " .. tostring(err))
    end
end

-- ---------------------------------------------------------------------------
-- Vehicle meta  (static attributes, written every 10 s)
-- ---------------------------------------------------------------------------

-- vehicle.operatingTime is in milliseconds at runtime (the savegame's
-- vehicles.xml stores seconds). Returns hours with one decimal.
function FarmMonitor.operatingHours(operatingTime)
    if operatingTime == nil or operatingTime <= 0 then return 0 end
    return MathUtil.round(operatingTime / 3600000 * 10) / 10
end

-- Real bounding size of a vehicle, from vehicle.size (built by the game from
-- <base><size> of the vehicle XML). The box is centred at (widthOffset,
-- lengthOffset) in the root node frame (X sideways, Z forward).
function FarmMonitor.vehicleSize(vehicle)
    local s = vehicle and vehicle.size
    if type(s) ~= "table" then return nil end
    local w, l = tonumber(s.width), tonumber(s.length)
    if w == nil or l == nil or w <= 0 or l <= 0 then return nil end
    local function cm(v) return MathUtil.round((tonumber(v) or 0) * 100) / 100 end
    return FarmMonitor.obj(
        "width",        cm(w),
        "length",       cm(l),
        "widthOffset",  cm(s.widthOffset),
        "lengthOffset", cm(s.lengthOffset)
    )
end

function FarmMonitor:collectVehicleMeta()
    local result = FarmMonitor.arr()
    local farmId = g_currentMission:getFarmId()

    local fuelFillTypeIndices = {}
    if g_fillTypeManager and g_fillTypeManager.fillTypes then
        for idx, ft in ipairs(g_fillTypeManager.fillTypes) do
            if ft.name == "DIESEL" or ft.name == "ELECTRICCHARGE" or ft.name == "METHANE" then
                fuelFillTypeIndices[idx] = ft.name
            end
        end
    end

    for _, vehicle in pairs(g_currentMission.vehicleSystem.vehicles) do
        if not (vehicle.isPallet or vehicle.isShippingContainer)
            and vehicle.rootNode ~= nil
            and vehicle.getOwnerFarmId ~= nil
            and vehicle:getOwnerFarmId() == farmId
        then
            -- Use vehicle.xmlFile.filename (GarageMenu approach) with configFileName as fallback
            local xmlPath = (vehicle.xmlFile and vehicle.xmlFile.filename)
                         or vehicle.configFileName
                         or ""

            if xmlPath ~= "" then
                -- Store item lookup: categoryName, brand (single pcall)
                local brand    = ""
                local category = ""
                if g_storeManager then
                    local ok2, si = pcall(function()
                        return g_storeManager:getItemByXMLFilename(xmlPath)
                    end)
                    if ok2 and si then
                        category = si.categoryName or ""
                        if si.brandIndex and g_brandManager then
                            local b = g_brandManager:getBrandByIndex(si.brandIndex)
                            if b then brand = b.title or "" end
                        end
                    end
                end

                -- Only include vehicles with a meaningful shop category
                if category ~= "" then
                    local name = ""
                    if vehicle.getName ~= nil then name = vehicle:getName() or "" end

                    local propState = "owned"
                    local ps = vehicle.propertyState
                    if ps == 3 then propState = "leased"
                    elseif ps == 4 then propState = "mission" end

                    local fuelType = nil
                    local fuelCap  = 0
                    if vehicle.spec_fillUnit ~= nil and vehicle.spec_fillUnit.fillUnits ~= nil then
                        for _, fu in ipairs(vehicle.spec_fillUnit.fillUnits) do
                            local cap = fu.capacity or 0
                            if cap < 1e9 then
                                local ftName = fuelFillTypeIndices[fu.fillType]
                                if ftName then
                                    fuelType = fuelType or ftName
                                    fuelCap  = fuelCap  + cap
                                end
                            end
                        end
                    end

                    local opHours = FarmMonitor.operatingHours(vehicle.operatingTime)

                    local motorKw = nil
                    if vehicle.spec_motorized ~= nil then
                        local kw = vehicle.spec_motorized.peakMotorPower
                                or (vehicle.spec_motorized.motor and vehicle.spec_motorized.motor.peakMotorPower)
                                or (vehicle.spec_motorized.motor and vehicle.spec_motorized.motor.maxMotorPower)
                        if kw ~= nil and kw > 0 then motorKw = MathUtil.round(kw) end
                    end

                    -- Working width (largest workArea, or sprayer width as fallback)
                    local workWidth = 0
                    if vehicle.spec_workArea ~= nil and vehicle.spec_workArea.workAreas ~= nil then
                        for _, area in ipairs(vehicle.spec_workArea.workAreas) do
                            local w = area.workWidth or 0
                            if w > workWidth then workWidth = w end
                        end
                    end
                    if workWidth == 0 and vehicle.spec_sprayer ~= nil then
                        local ok, w = pcall(function()
                            return vehicle.spec_sprayer.usageScale
                               and vehicle.spec_sprayer.usageScale.workingWidth
                        end)
                        if ok and w and w > 0 then workWidth = w end
                    end
                    workWidth = workWidth > 0 and (MathUtil.round(workWidth * 10) / 10) or nil
                    local workInfo = FarmMonitor:getToolWorkInfo(vehicle)
                    local toolFruits = FarmMonitor:getToolFruits(vehicle)
                    local storeCrops = nil
                    if g_storeManager ~= nil and vehicle.configFileName ~= nil then
                        local okItem, item = pcall(g_storeManager.getItemByXMLFilename, g_storeManager, vehicle.configFileName)
                        if okItem then storeCrops = FarmMonitor:getStoreItemCrops(item) end
                    end

                    -- Vehicle colors (designColor + baseColor, fallback to any available color config)
                    local color1 = nil
                    local color2 = nil
                    if vehicle.configurations and vehicle.configurationData then
                        local function getVehicleColor(configName)
                            local idx = vehicle.configurations[configName]
                            if not idx then return nil end
                            local configData = vehicle.configurationData[configName]
                            if not configData then return nil end
                            local entry = configData[idx]
                            local c = entry and entry.color
                            if not c then
                                local ok, res = pcall(ConfigurationUtil.getColorByConfigId, vehicle, configName, idx)
                                if ok and res then c = res end
                            end
                            if c and type(c) == "table" then
                                local r = math.min(255, math.max(0, MathUtil.round((c[1] or 0) * 255)))
                                local g = math.min(255, math.max(0, MathUtil.round((c[2] or 0) * 255)))
                                local b = math.min(255, math.max(0, MathUtil.round((c[3] or 0) * 255)))
                                return string.format("#%02x%02x%02x", r, g, b)
                            end
                            return nil
                        end
                        -- Preferred color configs first
                        local ok1, r1 = pcall(getVehicleColor, "designColor")
                        if ok1 then color1 = r1 end
                        local ok2, r2 = pcall(getVehicleColor, "baseColor")
                        if ok2 then color2 = r2 end
                        -- Fallback: scan all configurationData for any entry with a color
                        if color1 == nil or color2 == nil then
                            for configName, _ in pairs(vehicle.configurationData) do
                                if configName ~= "designColor" and configName ~= "baseColor" then
                                    local ok, col = pcall(getVehicleColor, configName)
                                    if ok and col then
                                        if color1 == nil then
                                            color1 = col
                                        elseif color2 == nil and col ~= color1 then
                                            color2 = col
                                            break
                                        end
                                    end
                                end
                            end
                        end
                    end

                    table.insert(result, FarmMonitor.obj(
                        "id",        tostring(vehicle.rootNode),
                        "name",      name,
                        "brand",     brand,
                        "category",  category,
                        "propState", propState,
                        "age",       vehicle.age or 0,
                        "price",     MathUtil.round(vehicle.price or 0),
                        "opHours",   opHours,
                        "fuelType",  fuelType,
                        "fuelCap",   MathUtil.round(fuelCap),
                        "motorKw",   motorKw,
                        "workWidth", workWidth,
                        "workSpeed", workInfo and workInfo.workSpeed or nil,
                        "workAreaTypes", workInfo and workInfo.workAreaTypes or nil,
                        "sprayFillTypes", workInfo and workInfo.sprayFillTypes or nil,
                        "sowFruits", toolFruits and toolFruits.sowFruits or nil,
                        "harvestFruits", toolFruits and toolFruits.harvestFruits or nil,
                        "sowCategories", storeCrops and storeCrops.sowCategories or nil,
                        "harvestCategories", storeCrops and storeCrops.harvestCategories or nil,
                        "harvestFruitNames", storeCrops and storeCrops.harvestFruitNames or nil,
                        "color1",    color1,
                        "color2",    color2,
                        "size",      FarmMonitor.vehicleSize(vehicle)
                    ))
                end
            end
        end
    end

    return result
end

function FarmMonitor:collectAndSaveVehicleMeta()
    local ok, err = pcall(function()
        local ts     = getDate("%Y-%m-%dT%H:%M:%S")
        local farmId = g_currentMission:getFarmId()
        FarmMonitor:writeJSON(FarmMonitor.paths.vehicleMeta, FarmMonitor.obj(
            "timestamp",  ts,
            "farmId",     farmId,
            "savegameId", FarmMonitor.savegameId,
            "vehicles",   FarmMonitor:collectVehicleMeta()
        ))
    end)
    if not ok then
        print("[FarmMonitor] ERROR during vehicleMeta collect: " .. tostring(err))
    end
end

-- ---------------------------------------------------------------------------
-- Soil Field Mask
-- ---------------------------------------------------------------------------

-- Baut ein flaches Boolean-Array (1D, index = zi*res + xi + 1).
-- true  = Zelle liegt in mindestens einem Feld des gewählten Scan-Modus.
-- false = überspringen, direkt 0 schreiben.
-- Wird einmal gebaut und bei Modus-Wechsel oder Feldkauf/-verkauf neu gebaut.
function FarmMonitor:buildSoilFieldMask(res)
    local mission = g_currentMission
    if mission == nil or g_farmlandManager == nil then return nil end

    local terrainSize = mission.terrainSize or 2048
    local cellSize    = terrainSize / res
    local half        = terrainSize / 2
    local farmId      = mission:getFarmId()

    -- Punkt-in-Polygon (Ray-Casting): Strahl nach rechts, zählt Kantenschnitte
    local function pointInPolygon(wx, wz, px, pz)
        local inside = false
        local j = #px
        for i = 1, #px do
            if ((pz[i] > wz) ~= (pz[j] > wz)) and
               (wx < (px[j] - px[i]) * (wz - pz[i]) / (pz[j] - pz[i]) + px[i]) then
                inside = not inside
            end
            j = i
        end
        return inside
    end

    -- Polygone aller relevanten Felder sammeln (inkl. Bounding Box als Vorfilter)
    local polygons = {}
    for _, farmland in pairs(g_farmlandManager.farmlands or {}) do
        local isRelevant = (FarmMonitor.soilScanMode == "all") or (farmland.farmId == farmId)
        if isRelevant and farmland.field ~= nil then
            local poly = farmland.field.densityMapPolygon
            if poly ~= nil and poly.pointsX ~= nil and #poly.pointsX >= 3 then
                local minX, maxX, minZ, maxZ = math.huge, -math.huge, math.huge, -math.huge
                for i, px in ipairs(poly.pointsX) do
                    local pz = poly.pointsZ[i] or 0
                    if px < minX then minX = px end
                    if px > maxX then maxX = px end
                    if pz < minZ then minZ = pz end
                    if pz > maxZ then maxZ = pz end
                end
                table.insert(polygons, {
                    px = poly.pointsX, pz = poly.pointsZ,
                    minX = minX, maxX = maxX, minZ = minZ, maxZ = maxZ,
                })
            end
        end
    end

    -- Maske füllen: Bounding Box als Schnelltest, dann exaktes Punkt-in-Polygon
    local mask = {}
    for zi = 0, res - 1 do
        local wz = -half + zi * cellSize + cellSize * 0.5
        for xi = 0, res - 1 do
            local wx = -half + xi * cellSize + cellSize * 0.5
            local hit = false
            for _, p in ipairs(polygons) do
                if wx >= p.minX and wx <= p.maxX and wz >= p.minZ and wz <= p.maxZ then
                    if pointInPolygon(wx, wz, p.px, p.pz) then
                        hit = true
                        break
                    end
                end
            end
            mask[zi * res + xi + 1] = hit
        end
    end

    print(string.format("[FarmMonitor] Soil mask gebaut: %d×%d, Modus=%s, %d Felder",
        res, res, FarmMonitor.soilScanMode, #polygons))
    return mask
end

function FarmMonitor:initSoilState()
    if not g_currentMission or not g_currentMission.isMissionStarted then return nil end
    -- On-Demand: kein Layer angezeigt → gar nichts aufbauen (kein Scan, 0 CPU).
    -- Früh prüfen, damit im Leerlauf nicht jeden Tick die defs-Tabelle (inkl.
    -- fgs:getMaxValue-Calls) gebaut wird.
    local active = FarmMonitor.soilActiveLayers or {}
    if next(active) == nil then return nil end
    local mission = g_currentMission
    local fgs = mission.fieldGroundSystem
    if fgs == nil or FieldDensityMap == nil or DensityCoordType == nil then return nil end
    local outputDir = FarmMonitor.paths.outputDir
    if outputDir == nil then return nil end

    local terrainSize = mission.terrainSize or 2048
    local res = FarmMonitor.soilResolution or 128

    -- noDataVal: Wert für maskierte Zellen (außerhalb von Feldern)
    --   above:false Layer (lime/spray/plow/mulch): 255 = "optimal, kein Problem" → wird nicht als Warnung gerendert
    --   above:true  Layer (weed/stone/roller):       0 = "kein Problem"           → wird nicht als Warnung gerendert
    local defs = {
        { name = "weed",   getMap = function() return mission.weedSystem and mission.weedSystem:getDensityMapData() end, maxVal = 9, order = FarmMonitor.WEED_SCAN_ORDER, noDataVal = 0   },
        { name = "stone",  getMap = function() return mission.stoneSystem and mission.stoneSystem:getDensityMapData() end, maxVal = 4,                                      noDataVal = 0   },
        { name = "plow",   getMap = function() return fgs:getDensityMapData(FieldDensityMap.PLOW_LEVEL) end,           minVal = 1,                                          noDataVal = 254 },
        { name = "spray",  getMap = function() return fgs:getDensityMapData(FieldDensityMap.SPRAY_LEVEL) end,          maxVal = fgs:getMaxValue(FieldDensityMap.SPRAY_LEVEL), noDataVal = 254 },
        { name = "lime",   getMap = function() return fgs:getDensityMapData(FieldDensityMap.LIME_LEVEL) end,           maxVal = fgs:getMaxValue(FieldDensityMap.LIME_LEVEL),  noDataVal = 254 },
        { name = "mulch",  getMap = function() return fgs:getDensityMapData(FieldDensityMap.STUBBLE_SHRED_LEVEL) end,  minVal = 1,                                          noDataVal = 254 },
        { name = "roller", getMap = function() return fgs:getDensityMapData(FieldDensityMap.ROLLER_LEVEL) end,         minVal = 1,                                          noDataVal = 0   },
    }

    -- Nur Layer bauen, die gerade in einem Browser angezeigt werden (active s.o.)
    -- Build cached modifier/filter per layer (mapId is stable across frames)
    local layers = {}
    for _, def in ipairs(defs) do
        if active[def.name] then
        local ok, mapId, firstCh, numCh = pcall(def.getMap)
        if ok and mapId ~= nil then
            local mod = DensityMapModifier.new(mapId, firstCh, numCh, g_terrainNode)
            layers[#layers + 1] = {
                name      = def.name,
                mod       = mod,
                flt       = DensityMapFilter.new(mod),
                maxVal    = def.maxVal,
                order     = def.order,
                minVal    = def.minVal or 1,
                noDataVal = def.noDataVal or 0,
            }
        end
        end
    end

    if #layers == 0 then return nil end

    -- Feldmaske aufbauen (überspringt Zellen außerhalb von Feldern)
    FarmMonitor.soilFieldMask = FarmMonitor:buildSoilFieldMask(res)

    return {
        layers      = layers,
        outputDir   = outputDir,
        terrainSize = terrainSize,
        res         = res,
        cellSize    = terrainSize / res,
        half        = terrainSize / 2,
        rowsPerTick = FarmMonitor.soilRowsPerTick or 2,
        layerIdx         = 1,          -- C: current layer in round-robin
        currentRow       = 0,          -- A: next row to sample
        values           = {},         -- accumulator for current layer
        layerStartTime   = getTime(),  -- for perf logging
        lastLayerData    = {},         -- cache: last written data string per layer name
    }
end

-- Weed states by severity, not by number (data/maps/maps_weed.xml): live
-- weeds first (5 heavy; 4, 3 and 6 hoed penalize; 2, 1 young), then the
-- weeds the herbicide killed (7-9), which carry higher numbers. A cell
-- exports the first state it holds in this order.
FarmMonitor.WEED_SCAN_ORDER = { 5, 4, 3, 6, 2, 1, 9, 8, 7 }

function FarmMonitor:stepSoilExport()
    local st = FarmMonitor.soilState
    local layer = st.layers[st.layerIdx]
    if layer == nil then return end

    local mod      = layer.mod
    local flt      = layer.flt
    local maxVal   = layer.maxVal
    local minVal   = layer.minVal
    local res      = st.res
    local cellSize = st.cellSize
    local half     = st.half
    local endRow   = math.min(st.currentRow + st.rowsPerTick - 1, res - 1)
    local mask     = FarmMonitor.soilFieldMask  -- nil → kein Filter, alles scannen
    -- States in the order they are looked for: by severity when the layer
    -- gives one, otherwise from maxVal down.
    local order = layer.order
    if order == nil and maxVal then
        order = {}
        for lv = maxVal, 1, -1 do order[#order + 1] = lv end
    end

    for zi = st.currentRow, endRow do
        for xi = 0, res - 1 do
            -- Zelle außerhalb aller Felder → noDataVal, kein executeGet
            if mask ~= nil and not mask[zi * res + xi + 1] then
                st.values[#st.values + 1] = layer.noDataVal
            else
                local wx = -half + xi * cellSize
                local wz = -half + zi * cellSize
                mod:setParallelogramWorldCoords(
                    wx, wz, wx + cellSize, wz, wx, wz + cellSize,
                    DensityCoordType.POINT_POINT_POINT)

                local v = 0
                if maxVal then
                    for _, lv in ipairs(order) do
                        flt:setValueCompareParams(DensityValueCompareType.EQUAL, lv)
                        local _, area, _ = mod:executeGet(flt)
                        if area > 0 then
                            v = math.floor(lv / maxVal * 255)
                            break
                        end
                    end
                else
                    -- EQUAL-only scan: GREATER_OR_EQUAL not available in mod sandbox
                    for lv = 7, minVal, -1 do
                        flt:setValueCompareParams(DensityValueCompareType.EQUAL, lv)
                        local _, area, _ = mod:executeGet(flt)
                        if area > 0 then v = 255; break end
                    end
                end
                st.values[#st.values + 1] = v
            end
        end
    end

    st.currentRow = endRow + 1

    if st.currentRow >= res then
        -- Layer complete — write file
        local name = layer.name
        local vals = st.values
        local writeOk, writeErr = pcall(function()
            local f = io.open(st.outputDir .. "layer_" .. name .. ".json", "w")
            if f == nil then error("cannot open file") end
            -- savegameId lets the dashboard reject stale overlays after a savegame
            -- switch (old map's layer_*.json may still be on disk until re-scanned).
            f:write('{"savegameId":"' .. tostring(FarmMonitor.savegameId or "") .. '","layer":"' .. name .. '","res":' .. res .. ',"data":[')
            f:write(table.concat(vals, ","))
            f:write(']}')
            f:close()
        end)
        if not writeOk then
            print("[FarmMonitor] ERROR writing layer_" .. name .. ": " .. tostring(writeErr))
        end

        if FarmMonitor.perfLogEnabled then
            appendPerfLine("soil_" .. name, getTime() - st.layerStartTime, nil)
        end

        -- Advance to next layer (C: round-robin)
        st.layerIdx       = (st.layerIdx % #st.layers) + 1
        st.currentRow     = 0
        st.values         = {}
        st.layerStartTime = getTime()
    end
end

function FarmMonitor:collectAndSaveVehicles()
    local ok, err = pcall(function()
        local ts     = getDate("%Y-%m-%dT%H:%M:%S")
        local farmId = g_currentMission:getFarmId()
        FarmMonitor:writeJSON(FarmMonitor.paths.vehicles, FarmMonitor.obj(
            "timestamp",  ts,
            "farmId",     farmId,
            "savegameId", FarmMonitor.savegameId,
            "vehicles",   FarmMonitor:collectVehicles()
        ))
    end)
    if not ok then
        print("[FarmMonitor] ERROR during vehicle collect: " .. tostring(err))
    end
end

-- ---------------------------------------------------------------------------
-- Fields the player made: worked ground on an owned farmland that has no
-- Field object, so collectFields does not see it. Each such farmland is
-- sampled on an 8 m grid (its cells found once from the farmland map, then
-- cached); the majority crop and its majority stage win, empty cells are
-- ignored. Spec: docs/specs/2026-11-28-map-crop-layer-design.md
-- ---------------------------------------------------------------------------
FarmMonitor.PLAYER_FIELD_CELL = 8
FarmMonitor.playerMadeCells = nil -- { key = "55,57", cells = { [id] = { {x, z}, … } } }

local function ownedFarmlands(farmId, withoutField)
    local list = {}
    for _, farmland in pairs(g_farmlandManager.farmlands or {}) do
        if farmland ~= nil and farmland.showOnFarmlandsScreen and farmland.farmId == farmId
            and (not withoutField or farmland.field == nil) then
            table.insert(list, farmland)
        end
    end
    table.sort(list, function(a, b) return (a.id or 0) < (b.id or 0) end)
    return list
end

-- Grid cells of every owned farmland, found once from the farmland map and
-- cached until the set of owned farmlands changes.
local function ownedFarmlandCells(farmlands)
    local ids, wanted = {}, {}
    for _, f in ipairs(farmlands) do
        table.insert(ids, tostring(f.id))
        wanted[f.id] = true
    end
    local key = table.concat(ids, ",")
    local cache = FarmMonitor.playerMadeCells
    if cache ~= nil and cache.key == key then return cache.cells end
    local cells = {}
    local size = g_currentMission.terrainSize or 2048
    local step = FarmMonitor.PLAYER_FIELD_CELL
    local half = size / 2
    for z = -half + step / 2, half, step do
        for x = -half + step / 2, half, step do
            local id = g_farmlandManager:getFarmlandIdAtWorldPosition(x, z)
            if wanted[id] then
                cells[id] = cells[id] or {}
                table.insert(cells[id], { x, z })
            end
        end
    end
    FarmMonitor.playerMadeCells = { key = key, cells = cells }
    return cells
end

-- Majority crop of a farmland's cells, empty cells ignored, then that crop's
-- majority stage, and the centre of the cropped cells.
local function majorityFruit(cells)
    local counts, total, sx, sz, n = {}, {}, 0, 0, 0
    for _, c in ipairs(cells or {}) do
        local ftIdx, gs = FSDensityMapUtil.getFruitTypeIndexAtWorldPos(c[1], c[2])
        if ftIdx ~= nil and ftIdx > 0 then
            counts[ftIdx] = counts[ftIdx] or {}
            counts[ftIdx][gs or 0] = (counts[ftIdx][gs or 0] or 0) + 1
            total[ftIdx] = (total[ftIdx] or 0) + 1
            sx, sz, n = sx + c[1], sz + c[2], n + 1
        end
    end
    local bestFt, bestN = nil, 0
    for idx, k in pairs(total) do
        if k > bestN or (k == bestN and idx < bestFt) then bestFt, bestN = idx, k end
    end
    if bestFt == nil then return nil, nil, nil, nil end
    local bestGs, gsN = 0, -1
    for gs, k in pairs(counts[bestFt]) do
        if k > gsN or (k == gsN and gs < bestGs) then bestGs, gsN = gs, k end
    end
    return bestFt, bestGs, sx / n, sz / n
end

-- Majority crop and stage of one of the farm's farmlands (nil for another
-- farm's, or without a farmland map). Map fields use it too: their centre can
-- miss the crop the game saved (field 53 read WHEAT at its centre, OAT ready
-- in the savegame, 2026-11-28).
function FarmMonitor:farmlandMajorityFruit(farmlandId)
    if g_farmlandManager == nil or g_farmlandManager.getFarmlandIdAtWorldPosition == nil then return nil end
    local farmlands = ownedFarmlands(g_currentMission:getFarmId(), false)
    local cells = ownedFarmlandCells(farmlands)
    if cells[farmlandId] == nil then return nil end
    local ftIdx, gs = majorityFruit(cells[farmlandId])
    return ftIdx, gs
end

-- Rice paddy area of one of the farm's farmlands, in ha: its cells whose
-- field type is the game's rice field, read with the sowing machine's own
-- check (FSDensityMapUtil.getFieldTypeAtWorldPos). 0 on a map without the
-- field type layer (that function reads it unchecked), nil when the game
-- has no field types.
function FarmMonitor:farmlandRicePaddyHa(farmlandId)
    if FieldType == nil or FieldType.RICE == nil or FSDensityMapUtil == nil
        or FSDensityMapUtil.getFieldTypeAtWorldPos == nil
        or g_farmlandManager == nil or g_farmlandManager.getFarmlandIdAtWorldPosition == nil then
        return nil
    end
    local fgs = g_currentMission.fieldGroundSystem
    if FieldDensityMap == nil or FieldDensityMap.FIELD_TYPE == nil or fgs == nil
        or fgs:getDensityMapData(FieldDensityMap.FIELD_TYPE) == nil then
        return 0
    end
    local cells = ownedFarmlandCells(ownedFarmlands(g_currentMission:getFarmId(), false))
    local n = 0
    for _, c in ipairs(cells[farmlandId] or {}) do
        if FSDensityMapUtil.getFieldTypeAtWorldPos(c[1], c[2]) == FieldType.RICE then n = n + 1 end
    end
    local step = FarmMonitor.PLAYER_FIELD_CELL
    return MathUtil.round(n * step * step / 100) / 100
end

-- Crop state of a fruit type at a growth stage, as in fields.json.
local function fruitState(ft, gs)
    return {
        name = ft.name or "",
        title = (ft.fillType and ft.fillType.title) or ft.name or "",
        growthStage = gs or 0,
        minHarvest = ft.minHarvestingGrowthState or 0,
        maxHarvest = ft.maxHarvestingGrowthState or 0,
        harvestReady = ft:getIsHarvestReady(gs),
        needsPreparation = ft:getIsPreparable(gs),
        cut = ft:getIsCut(gs),
        withered = ft:getIsWithered(gs),
    }
end

function FarmMonitor:collectPlayerMadeFields()
    local result = FarmMonitor.arr()
    if g_farmlandManager == nil or g_farmlandManager.getFarmlandIdAtWorldPosition == nil then return result end
    local farmId = g_currentMission:getFarmId()
    local farmlands = ownedFarmlands(farmId, true)
    if #farmlands == 0 then return result end
    local cells = ownedFarmlandCells(ownedFarmlands(farmId, false))
    for _, farmland in ipairs(farmlands) do
        local bestFt, bestGs, cx, cz = majorityFruit(cells[farmland.id])
        local state = nil
        if bestFt ~= nil then
            local ft = g_fruitTypeManager:getFruitTypeByIndex(bestFt)
            if ft ~= nil then state = fruitState(ft, bestGs) end
        end
        state = state or { name = "", title = "", growthStage = 0, minHarvest = 0, maxHarvest = 0,
            harvestReady = false, needsPreparation = false, cut = false, withered = false }
        table.insert(result, FarmMonitor.obj(
            "id",               farmland.name or tostring(farmland.id or 0),
            "farmlandId",       farmland.id or 0,
            "owned",            true,
            "playerMade",       true,
            "cx",               cx and (MathUtil.round(cx * 10) / 10) or nil,
            "cz",               cz and (MathUtil.round(cz * 10) / 10) or nil,
            "area",             MathUtil.round((farmland.areaInHa or 0) * 100) / 100,
            "fruitType",        state.name,
            "fruitTitle",       state.title,
            "growthStage",      state.growthStage,
            "minHarvest",       state.minHarvest,
            "maxHarvest",       state.maxHarvest,
            "harvestReady",     state.harvestReady,
            "needsPreparation", state.needsPreparation,
            "withered",         state.withered,
            "cut",              state.cut,
            "ricePaddyHa",      self:farmlandRicePaddyHa(farmland.id)
        ))
    end
    return result
end

function FarmMonitor:collectFields()
    local result  = FarmMonitor.arr()
    local farmId  = g_currentMission:getFarmId()
    local mission = g_currentMission
    if g_farmlandManager == nil then return result end

    local yieldSettings = {
        plowingRequired = (mission.missionInfo ~= nil) and (mission.missionInfo.plowingRequiredEnabled ~= false),
        limeRequired    = (mission.missionInfo ~= nil) and (mission.missionInfo.limeRequired ~= false),
        weedsEnabled    = (mission.missionInfo ~= nil) and (mission.missionInfo.weedsEnabled ~= false),
    }

    local samplers = buildFieldSoilSamplers()

    -- Spray type application rates (liters per hectare = litersPerSecond * 36000)
    local function sprayLph(name)
        if g_sprayTypeManager == nil then return 0 end
        local st = g_sprayTypeManager:getSprayTypeByName(name)
        if st == nil or st.litersPerSecond == nil then return 0 end
        return st.litersPerSecond * 36000
    end
    local limeLph  = sprayLph("LIME")
    local fertLph  = sprayLph("FERTILIZER")
    local herbLph  = sprayLph("HERBICIDE")

    for _, farmland in pairs(g_farmlandManager.farmlands or {}) do
        if farmland ~= nil
            and farmland.showOnFarmlandsScreen
            and farmland.field ~= nil
        then
            local owned  = (farmland.farmId == farmId)
            local field  = farmland.field
            local areaHa      = farmland.areaInHa or 0
            local fieldAreaHa = field.areaHa or 0

            -- Field polygon (exported for all fields)
            local polygon = nil
            if field.densityMapPolygon ~= nil then
                local pxArr = FarmMonitor.arr()
                local pzArr = FarmMonitor.arr()
                local pts = field.densityMapPolygon
                if pts.pointsX ~= nil then
                    for i, v in ipairs(pts.pointsX) do
                        table.insert(pxArr, MathUtil.round(v * 10) / 10)
                        table.insert(pzArr, MathUtil.round((pts.pointsZ[i] or 0) * 10) / 10)
                    end
                end
                if #pxArr > 0 then
                    polygon = FarmMonitor.obj("x", pxArr, "z", pzArr)
                end
            end
            local cx, cz = field:getCenterOfFieldWorldPosition()

            -- For unowned fields: only export outline data, skip expensive calculations
            if not owned then
                table.insert(result, FarmMonitor.obj(
                    "id",         farmland.name or tostring(farmland.id or 0),
                    "farmlandId", farmland.id or 0,
                    "owned",      false,
                    "cx",         cx ~= nil and (MathUtil.round(cx * 10) / 10) or nil,
                    "cz",         cz ~= nil and (MathUtil.round(cz * 10) / 10) or nil,
                    "polygon",    polygon,
                    "area",       MathUtil.round(areaHa * 100) / 100
                ))
            else

            -- Fruit type & growth state via density map at field centre
            local fruitTypeName        = ""
            local fruitTypeTitle       = ""
            local growthStage          = 0
            local minHarvest           = 0
            local maxHarvest           = 0
            local harvestReady         = false
            local withered             = false
            local isCut                = false
            local fruitTypeIndex       = nil
            local needsPreparation     = false
            local seedLph              = nil
            local seedTotal            = nil

            -- Owned fields: the majority crop and stage of the farmland's cells,
            -- the centre read only as a fallback (it can miss the crop).
            local ftIdx, gs = nil, nil
            if owned then ftIdx, gs = self:farmlandMajorityFruit(farmland.id) end
            if ftIdx == nil and cx ~= nil then
                ftIdx, gs = FSDensityMapUtil.getFruitTypeIndexAtWorldPos(cx, cz)
            end
            do
                if ftIdx ~= nil and ftIdx > 0 then
                    fruitTypeIndex = ftIdx
                    local ft = g_fruitTypeManager:getFruitTypeByIndex(ftIdx)
                    if ft ~= nil then
                        fruitTypeName     = ft.name or ""
                        fruitTypeTitle    = (ft.fillType and ft.fillType.title) or ft.name or ""
                        growthStage       = gs or 0
                        minHarvest        = ft.minHarvestingGrowthState or 0
                        maxHarvest        = ft.maxHarvestingGrowthState or 0
                        harvestReady      = ft:getIsHarvestReady(growthStage)
                        needsPreparation  = ft:getIsPreparable(growthStage)
                        isCut             = ft:getIsCut(growthStage)
                        withered          = ft:getIsWithered(growthStage)
                        -- Fallback: custom map crops may define post-harvest stages
                        -- (e.g. tyre tracks) with isCut="false". Any stage above the
                        -- highest known cut stage is treated as harvested.
                        if not harvestReady and not isCut and not withered and not needsPreparation then
                            local maxCutStage = ft.cutState or 0
                            if ft.cutStates then
                                for k, _ in pairs(ft.cutStates) do
                                    if k > maxCutStage then maxCutStage = k end
                                end
                            end
                            if maxCutStage > 0 and growthStage > maxCutStage then
                                isCut = true
                            end
                        end
                        -- Seed requirement for this fruit type
                        if ft.seedUsagePerSqm ~= nil and ft.seedUsagePerSqm > 0 then
                            local lph = ft.seedUsagePerSqm * 10000
                            seedLph   = MathUtil.round(lph * 10) / 10
                            seedTotal = MathUtil.round(lph * fieldAreaHa)
                        end
                    end
                end
            end

            -- Soil status via density maps
            local soil = {}
            if samplers ~= nil and cx ~= nil then
                soil = computeSoilStatus(field, samplers)
            end

            -- Harvest yield multiplier via engine function
            local yieldBonus = nil
            if fruitTypeIndex ~= nil and mission.getHarvestScaleMultiplier ~= nil then
                local sprayF  = (soil.fertPct or 0) / 100
                local plowF   = (not yieldSettings.plowingRequired) and 1 or (((soil.plowPct or 0) >= 90) and 1 or 0)
                local limeF   = (not yieldSettings.limeRequired)    and 1 or ((soil.limePct or 0) / 100)
                local weedPen = (not yieldSettings.weedsEnabled)    and 0 or ((soil.weedPct or 0) >= 10 and 1 or 0)
                local weedBon = math.max(0, 1 - weedPen)
                local mulchF  = (((soil.mulchPct or 0) >= 90) and 1 or 0)
                local rollF   = (((soil.needsRollingPct or 100) <= 10) and 1 or 0)
                local ok, m = pcall(mission.getHarvestScaleMultiplier, mission,
                    fruitTypeIndex, sprayF, plowF, limeF, weedBon, mulchF, rollF)
                if ok and type(m) == "number" then
                    yieldBonus = MathUtil.round((m - 1.0) * 1000) / 10  -- % with 1 decimal
                end
            end

            table.insert(result, FarmMonitor.obj(
                "id",              farmland.name or tostring(farmland.id or 0),
                "farmlandId",      farmland.id or 0,
                "owned",           true,
                "cx",              cx ~= nil and (MathUtil.round(cx * 10) / 10) or nil,
                "cz",              cz ~= nil and (MathUtil.round(cz * 10) / 10) or nil,
                "polygon",         polygon,
                "area",            MathUtil.round(areaHa * 100) / 100,
                "fieldArea",       MathUtil.round(fieldAreaHa * 100) / 100,
                "fruitType",       fruitTypeName,
                "fruitTitle",      fruitTypeTitle,
                "growthStage",     growthStage,
                "minHarvest",      minHarvest,
                "maxHarvest",      maxHarvest,
                "ricePaddyHa",     self:farmlandRicePaddyHa(farmland.id),
                "harvestReady",       harvestReady,
                "needsPreparation",  needsPreparation,
                "withered",          withered,
                "cut",               isCut,
                "yieldBonusPct",   yieldBonus,
                "mulchPct",        soil.mulchPct        or 0,
                "plowPct",         soil.plowPct         or 0,
                "needsRollingPct", soil.needsRollingPct or 0,
                "fertPct",         soil.fertPct         or 0,
                "limePct",         soil.limePct         or 0,
                "weedPct",         soil.weedPct         or 0,
                "stonePct",        soil.stonePct        or 0,
                "stonePickablePct", soil.stonePickablePct,
                "stoneGrassPct",   soil.stoneGrassPct,
                "seedLph",         seedLph,
                "seedTotal",       seedTotal,
                "matLimeLph",      limeLph > 0 and MathUtil.round(limeLph)             or nil,
                "matLimeTotal",    limeLph > 0 and MathUtil.round(limeLph * fieldAreaHa) or nil,
                "matFertLph",      fertLph > 0 and MathUtil.round(fertLph)             or nil,
                "matFertTotal",    fertLph > 0 and MathUtil.round(fertLph * fieldAreaHa) or nil,
                "matHerbLph",      herbLph > 0 and MathUtil.round(herbLph)             or nil,
                "matHerbTotal",    herbLph > 0 and MathUtil.round(herbLph * fieldAreaHa) or nil
            ))
            end -- owned
        end
    end

    table.sort(result, function(a, b)
        local na, nb = tonumber(a.id), tonumber(b.id)
        if na ~= nil and nb ~= nil then return na < nb end
        return tostring(a.id) < tostring(b.id)
    end)
    return result
end

-- ---------------------------------------------------------------------------
-- Husbandry helpers
-- ---------------------------------------------------------------------------

function FarmMonitor:countAnimals(placeable)
    local total = 0
    local spec = placeable.spec_husbandryAnimals
    if spec ~= nil and spec.clusterSystem ~= nil then
        local clusters = spec.clusterSystem:getClusters()
        for _, cluster in pairs(clusters) do
            if cluster.getNumAnimals ~= nil then
                total = total + cluster:getNumAnimals()
            elseif cluster.numAnimals ~= nil then
                total = total + cluster.numAnimals
            end
        end
    end
    return total
end

function FarmMonitor:maxAnimals(placeable)
    local spec = placeable.spec_husbandryAnimals
    if spec ~= nil then
        if spec.maxNumOfAnimals ~= nil then return spec.maxNumOfAnimals end
    end
    if placeable.getMaxNumOfAnimals ~= nil then
        return placeable:getMaxNumOfAnimals()
    end
    return 0
end

function FarmMonitor:getAnimalType(placeable)
    local spec = placeable.spec_husbandryAnimals
    if spec ~= nil then
        -- spec.animalType is the full type object loaded from XML
        if spec.animalType ~= nil and spec.animalType.name ~= nil then
            return spec.animalType.name
        end
        -- fallback: look up via animalSystem
        if spec.animalTypeIndex ~= nil then
            local animalSystem = g_currentMission and g_currentMission.animalSystem
            if animalSystem ~= nil and animalSystem.types ~= nil then
                local t = animalSystem.types[spec.animalTypeIndex]
                if t ~= nil then return t.name or "unknown" end
            end
        end
    end
    return "unknown"
end

function FarmMonitor:getFoodInfo(placeable)
    -- Use the base-game getFoodInfos() method when available
    if placeable.getFoodInfos ~= nil then
        local ok, infos = pcall(function() return placeable:getFoodInfos() end)
        if ok and type(infos) == "table" then
            local entries = FarmMonitor.arr()
            for _, info in ipairs(infos) do
                if not info.ignoreCapacity then
                    table.insert(entries, {
                        title    = info.title or "",
                        value    = MathUtil.round(info.value or 0),
                        capacity = MathUtil.round(info.capacity or 0),
                    })
                end
            end
            return entries
        end
    end

    -- Fallback: read spec_husbandryFood directly
    local spec = placeable.spec_husbandryFood
    if spec ~= nil then
        local level    = spec.fillLevel or 0
        local capacity = spec.capacity  or 0
        if capacity > 0 then
            return {{ title = "Food", value = MathUtil.round(level), capacity = MathUtil.round(capacity) }}
        end
    end

    return FarmMonitor.arr()
end

function FarmMonitor:getFoodTotal(placeable)
    if placeable.getTotalFood == nil or placeable.getFoodCapacity == nil then return nil end
    local capacity = placeable:getFoodCapacity()
    if capacity <= 0 then return nil end
    local value = placeable:getTotalFood()
    return {
        value    = MathUtil.round(value),
        capacity = MathUtil.round(capacity),
        ratio    = MathUtil.round(value / capacity * 100) / 100,
    }
end

function FarmMonitor:getWaterInfo(placeable)
    if placeable.spec_husbandryWater == nil then return nil end
    if placeable.getHusbandryCapacity == nil then return nil end
    local waterFt = g_fillTypeManager:getFillTypeByName("WATER")
    if waterFt == nil then return nil end
    local capacity = placeable:getHusbandryCapacity(waterFt.index)
    if capacity <= 0 then return nil end
    return {
        value    = MathUtil.round(placeable:getHusbandryFillLevel(waterFt.index)),
        capacity = MathUtil.round(capacity),
    }
end

function FarmMonitor:getStrawInfo(placeable)
    if placeable.getHusbandryCapacity == nil then return nil end
    local strawFt = g_fillTypeManager:getFillTypeByName("STRAW")
    if strawFt == nil then return nil end
    local capacity = placeable:getHusbandryCapacity(strawFt.index)
    if capacity <= 0 then return nil end
    return {
        value    = MathUtil.round(placeable:getHusbandryFillLevel(strawFt.index)),
        capacity = MathUtil.round(capacity),
    }
end

function FarmMonitor:getHealthInfo(placeable)
    local spec = placeable.spec_husbandryAnimals
    if spec == nil or spec.clusterSystem == nil then return nil end
    local clusters = spec.clusterSystem:getClusters()
    local numClusters = #clusters
    if numClusters == 0 then return nil end
    local health = 0
    for _, cluster in ipairs(clusters) do
        health = health + (cluster.health or 0)
    end
    return MathUtil.round(health / numClusters)
end

-- Hourly rates the game itself computes per building (sum of each cluster's
-- per-age curve / 24). The game moves `litersPerHour * timeAdjustment` on every
-- hour change, so timeAdjustment is exported with them. Outputs are further
-- scaled by the two production factors.
local function addOutputRates(outputs, litersPerHour)
    for fillTypeIndex, rate in pairs(litersPerHour or {}) do
        local name = g_fillTypeManager:getFillTypeNameByIndex(fillTypeIndex)
        if name ~= nil then
            table.insert(outputs, { fillType = name, litersPerHour = rate })
        end
    end
end

function FarmMonitor:getHusbandryRates(placeable)
    local husbandry = placeable.spec_husbandry
    if husbandry == nil then return nil end
    local rates = {
        timeAdjustment         = g_currentMission.environment.timeAdjustment,
        productionFactor       = husbandry.productionFactor,
        globalProductionFactor = husbandry.globalProductionFactor,
        outputs                = FarmMonitor.arr(),
    }
    if placeable.spec_husbandryFood ~= nil then
        rates.food = placeable.spec_husbandryFood.litersPerHour
    end
    local water = placeable.spec_husbandryWater
    if water ~= nil then
        rates.water = water.litersPerHour
        if water.automaticWaterSupply then rates.waterAutomatic = true end
    end
    local straw = placeable.spec_husbandryStraw
    if straw ~= nil then
        rates.straw  = straw.inputLitersPerHour
        rates.manure = straw.outputLitersPerHour
    end
    if placeable.spec_husbandryLiquidManure ~= nil then
        rates.liquidManure = placeable.spec_husbandryLiquidManure.litersPerHour
    end
    if placeable.spec_husbandryMilk ~= nil then
        addOutputRates(rates.outputs, placeable.spec_husbandryMilk.litersPerHour)
    end
    if placeable.spec_husbandryPallets ~= nil then
        addOutputRates(rates.outputs, placeable.spec_husbandryPallets.litersPerHour)
    end
    if placeable.spec_husbandryFeedingRobot ~= nil and placeable.spec_husbandryFeedingRobot.feedingRobot ~= nil then
        rates.feedingRobot = true
    end
    return rates
end

-- One-shot diagnostic of feeding robots (feedingRobotDebug.json). The robot
-- class is not in the scripting reference, so its fields are dumped at
-- runtime to find where it keeps its stock. Depth, keys and strings are
-- capped and cycles are marked, so the dump stays small.
FarmMonitor.DEBUG_MAX_KEYS   = 50
FarmMonitor.DEBUG_MAX_STRING = 200

function FarmMonitor:dumpValue(value, depthLeft, ancestors)
    local t = type(value)
    if t == "string" then
        if #value > FarmMonitor.DEBUG_MAX_STRING then
            return value:sub(1, FarmMonitor.DEBUG_MAX_STRING) .. "…"
        end
        return value
    elseif t == "number" or t == "boolean" then
        return value
    elseif t ~= "table" then
        return "<" .. t .. ">"
    end
    ancestors = ancestors or {}
    if ancestors[value] then return "<cycle>" end
    if depthLeft <= 0 then return "<table>" end

    ancestors[value] = true
    local keys = {}
    for k in pairs(value) do table.insert(keys, k) end
    table.sort(keys, function(a, b) return tostring(a) < tostring(b) end)
    local out = {}
    for i, k in ipairs(keys) do
        if i > FarmMonitor.DEBUG_MAX_KEYS then
            out.__truncated = #keys - FarmMonitor.DEBUG_MAX_KEYS
            break
        end
        out[tostring(k)] = FarmMonitor:dumpValue(value[k], depthLeft - 1, ancestors)
    end
    local mt = getmetatable(value)
    if mt ~= nil and type(mt.__index) == "table" then
        local methods = FarmMonitor.arr()
        for name, fn in pairs(mt.__index) do
            if type(fn) == "function" then table.insert(methods, tostring(name)) end
        end
        table.sort(methods)
        if #methods > 0 then out.__methods = methods end
    end
    ancestors[value] = nil
    return out
end

function FarmMonitor:collectFeedingRobotDebug(placeables)
    local rows = FarmMonitor.arr()
    for _, placeable in ipairs(placeables) do
        local spec = placeable.spec_husbandryFeedingRobot
        local robot = spec ~= nil and spec.feedingRobot or nil
        if robot ~= nil then
            local row = {
                uniqueId = placeable:getUniqueId() or "",
                name     = FarmMonitor:placeableName(placeable),
                robot    = FarmMonitor:dumpValue(robot, 3),
            }
            -- The mixing recipe sits too deep for the main dump; its
            -- ingredient shares are needed for days of stock per product.
            if type(robot.robot) == "table" and robot.robot.recipe ~= nil then
                row.recipe = FarmMonitor:dumpValue(robot.robot.recipe, 4)
            end
            local infoTable = {}
            local ok, err = pcall(function() robot:updateInfo(infoTable) end)
            if ok then
                row.info = FarmMonitor.arr()
                for _, entry in ipairs(infoTable) do
                    table.insert(row.info, { title = tostring(entry.title), text = tostring(entry.text) })
                end
            else
                row.infoError = tostring(err)
            end
            table.insert(rows, row)
        end
    end
    return rows
end

function FarmMonitor:exportFeedingRobotDebug()
    local placeables = g_currentMission.placeableSystem ~= nil and g_currentMission.placeableSystem.placeables or {}
    if #placeables == 0 then return end
    FarmMonitor.feedingRobotDebugExported = true
    local ok, err = pcall(function()
        FarmMonitor:writeJSON(FarmMonitor.paths.feedingRobotDebug, {
            savegameId = FarmMonitor.savegameId,
            robots     = FarmMonitor:collectFeedingRobotDebug(placeables),
        })
    end)
    if not ok then print("[FarmMonitor] feeding robot debug failed: " .. tostring(err)) end
end

-- One-shot diagnostic of production points (productionDebug.json), to confirm
-- on FS25 the field names known from FS22 (cyclesPerMinute, costsPerActiveMinute,
-- sharedThroughputCapacity), the direct-sell factor and its link to the economic
-- difficulty, and whether buying stations exist for production inputs.
function FarmMonitor:collectProductionDebug()
    local mission = g_currentMission
    local out = {
        savegameId         = FarmMonitor.savegameId,
        economicDifficulty = mission.missionInfo ~= nil and mission.missionInfo.economicDifficulty or nil,
        timeAdjustment     = mission.environment ~= nil and mission.environment.timeAdjustment or nil,
        daysPerPeriod      = mission.environment ~= nil and mission.environment.daysPerPeriod or nil,
        productionPointClass = FarmMonitor:dumpValue(ProductionPoint, 2),
        economyManagerClass  = EconomyManager ~= nil and FarmMonitor:dumpValue(EconomyManager, 2) or nil,
        economyManager       = FarmMonitor:dumpValue(mission.economyManager, 1),
        productionPoints     = FarmMonitor.arr(),
        buyingStations       = FarmMonitor.arr(),
    }
    local farmId = mission:getFarmId()
    for _, placeable in ipairs(mission.placeableSystem ~= nil and mission.placeableSystem.placeables or {}) do
        local spec = placeable.spec_productionPoint
        if spec ~= nil and spec.productionPoint ~= nil and placeable.ownerFarmId == farmId then
            local pp = spec.productionPoint
            local row = {
                uniqueId    = placeable:getUniqueId() or "",
                name        = FarmMonitor:placeableName(placeable),
                point       = FarmMonitor:dumpValue(pp, 1),
                productions = FarmMonitor.arr(),
            }
            for _, prod in ipairs(pp.productions or {}) do
                table.insert(row.productions, FarmMonitor:dumpValue(prod, 3))
            end
            table.insert(out.productionPoints, row)
        end
    end
    -- Buying stations: any loading or unloading station that is a BuyingStation.
    local seen = {}
    local storage = mission.storageSystem
    for _, getter in ipairs({ "getLoadingStations", "getUnloadingStations" }) do
        local ok, stations = pcall(function() return storage[getter](storage) end)
        if ok and type(stations) == "table" then
            for _, station in pairs(stations) do
                local isBuying = BuyingStation ~= nil and type(station.isa) == "function" and station:isa(BuyingStation)
                if isBuying and not seen[station] then
                    seen[station] = true
                    local okName, name = pcall(function() return station:getName() end)
                    table.insert(out.buyingStations, {
                        name    = okName and tostring(name) or "?",
                        station = FarmMonitor:dumpValue(station, 2),
                    })
                end
            end
        end
    end
    return out
end

function FarmMonitor:exportProductionDebug()
    local placeables = g_currentMission.placeableSystem ~= nil and g_currentMission.placeableSystem.placeables or {}
    if #placeables == 0 then return end
    FarmMonitor.productionDebugExported = true
    local ok, err = pcall(function()
        FarmMonitor:writeJSON(FarmMonitor.paths.productionDebug, FarmMonitor:collectProductionDebug())
    end)
    if not ok then print("[FarmMonitor] production debug failed: " .. tostring(err)) end
end

-- One-shot diagnostic for the contracts module (contractDebug.json), to
-- confirm before implementation: the WorkAreaType names and their lookup,
-- the mission types and their per-hectare rates, the game's own reward and
-- lease cost of each open mission, and for each own tool its speed limit,
-- its working areas and the speed and width its specialisations report.
local function contractCall(obj, method, ...)
    if obj == nil or type(obj[method]) ~= "function" then return nil end
    local ok, a = pcall(obj[method], obj, ...)
    if ok then return a end
    return nil
end

function FarmMonitor:collectContractDebug()
    local mission = g_currentMission
    local out = {
        savegameId          = FarmMonitor.savegameId,
        economicDifficulty  = mission.missionInfo ~= nil and mission.missionInfo.economicDifficulty or nil,
        vehicleUseCost      = AbstractMission ~= nil and AbstractMission.VEHICLE_USE_COST or nil,
        workAreaTypeClass   = WorkAreaType ~= nil and FarmMonitor:dumpValue(WorkAreaType, 1) or nil,
        workAreaTypeManager = FarmMonitor:dumpValue(g_workAreaTypeManager, 2),
        workAreaTypeNames   = {},
        missionTypes        = g_missionManager ~= nil and FarmMonitor:dumpValue(g_missionManager.missionTypes, 3) or nil,
        missions            = FarmMonitor.arr(),
        tools               = FarmMonitor.arr(),
    }
    if WorkAreaType ~= nil then
        for _, index in pairs(WorkAreaType) do
            if type(index) == "number" then
                out.workAreaTypeNames[tostring(index)] = contractCall(g_workAreaTypeManager, "getWorkAreaTypeNameByIndex", index)
            end
        end
    end

    local missions = contractCall(g_missionManager, "getMissions") or {}
    for _, m in ipairs(missions) do
        local open = m.farmId == nil and (MissionStatus == nil or m.status == MissionStatus.CREATED)
        if open and #out.missions < 30 then
            local field = m.field
            table.insert(out.missions, {
                type           = contractCall(m, "getMissionTypeName"),
                status         = m.status,
                reward         = contractCall(m, "getReward"),
                vehicleCosts   = contractCall(m, "getVehicleCosts"),
                farmlandId     = contractCall(field, "getId"),
                areaHa         = contractCall(field, "getAreaHa"),
                workAreaTypes  = FarmMonitor:dumpValue(m.workAreaTypes, 1),
                vehiclesToLoad = FarmMonitor:dumpValue(m.vehiclesToLoad, 2),
            })
        end
    end

    local farmId = mission:getFarmId()
    for _, v in ipairs(mission.vehicleSystem ~= nil and mission.vehicleSystem.vehicles or {}) do
        local areas = v.spec_workArea ~= nil and v.spec_workArea.workAreas or nil
        if v.ownerFarmId == farmId and areas ~= nil and #areas > 0 and #out.tools < 20 then
            local row = {
                name          = contractCall(v, "getName"),
                typeName      = v.typeName,
                speedLimit    = v.speedLimit,
                getSpeedLimit = contractCall(v, "getSpeedLimit"),
                workAreas     = {},
                sprayer       = v.spec_sprayer ~= nil and FarmMonitor:dumpValue(v.spec_sprayer, 2) or nil,
            }
            for i, area in ipairs(areas) do
                row.workAreas[tostring(i)] = {
                    type         = area.type,
                    typeName     = type(area.type) == "number" and contractCall(g_workAreaTypeManager, "getWorkAreaTypeNameByIndex", area.type) or nil,
                    functionName = area.functionName,
                    workWidth    = area.workWidth,
                }
            end
            local item = contractCall(g_storeManager, "getItemByXMLFilename", v.configFileName)
            if item ~= nil then row.storeSpecs = FarmMonitor:dumpValue(item.specs, 2) end
            table.insert(out.tools, row)
        end
    end
    return out
end

function FarmMonitor:exportContractDebug()
    local placeables = g_currentMission.placeableSystem ~= nil and g_currentMission.placeableSystem.placeables or {}
    if #placeables == 0 then return end
    FarmMonitor.contractDebugExported = true
    local ok, err = pcall(function()
        FarmMonitor:writeJSON(FarmMonitor.paths.contractDebug, FarmMonitor:collectContractDebug())
    end)
    if not ok then print("[FarmMonitor] contract debug failed: " .. tostring(err)) end
end

-- One-shot diagnostic for the strategy module (strategyDebug.json): the FS25
-- harvest scale ratios and multiplier, the economy's price and cost
-- multipliers, and the live prices and period factors of crops and inputs.
local STRATEGY_DEBUG_FILLTYPES = { "WHEAT", "BARLEY", "OAT", "CANOLA", "MAIZE", "SORGHUM", "SUNFLOWER", "SOYBEAN",
    "POTATO", "SUGARBEET", "GRASS_WINDROW", "SEEDS", "FERTILIZER", "LIQUIDFERTILIZER", "LIME", "HERBICIDE" }

local function strategyCall(fn, ...)
    if type(fn) ~= "function" then return nil end
    local ok, a = pcall(fn, ...)
    if ok then return a end
    return nil
end

function FarmMonitor:collectStrategyDebug()
    local mission = g_currentMission
    local out = {
        economicDifficulty   = mission.missionInfo ~= nil and mission.missionInfo.economicDifficulty or nil,
        missionHarvestFields = {},
        fieldStateClass      = FieldState ~= nil and FarmMonitor:dumpValue(FieldState, 1) or nil,
        economyManagerClass  = EconomyManager ~= nil and FarmMonitor:dumpValue(EconomyManager, 2) or nil,
        priceMultiplier      = EconomyManager ~= nil and strategyCall(EconomyManager.getPriceMultiplier) or nil,
        costMultiplier       = EconomyManager ~= nil and strategyCall(EconomyManager.getCostMultiplier) or nil,
        fillTypes            = {},
    }
    for k, v in pairs(mission) do
        if type(k) == "string" and k:lower():find("harvest") and type(v) ~= "function" and type(v) ~= "table" then
            out.missionHarvestFields[k] = v
        end
    end
    local wheat = g_fruitTypeManager ~= nil and strategyCall(g_fruitTypeManager.getFruitTypeByName, g_fruitTypeManager, "WHEAT") or nil
    local index = wheat ~= nil and wheat.index or 1
    local mult = mission.getHarvestScaleMultiplier
    out.harvestMultiplierAll1 = strategyCall(mult, mission, index, 1, 1, 1, 1, 1, 1, 0)
    out.harvestMultiplierAll0 = strategyCall(mult, mission, index, 0, 0, 0, 0, 0, 0, 0)
    out.harvestMultiplierSprayOnly = strategyCall(mult, mission, index, 1, 0, 0, 0, 0, 0, 0)
    for _, name in ipairs(STRATEGY_DEBUG_FILLTYPES) do
        local ft = g_fillTypeManager ~= nil and strategyCall(g_fillTypeManager.getFillTypeByName, g_fillTypeManager, name) or nil
        if ft ~= nil then
            out.fillTypes[name] = {
                index         = ft.index,
                pricePerLiter = ft.pricePerLiter,
                factors       = FarmMonitor:dumpValue(ft.economy ~= nil and ft.economy.factors or nil, 1),
            }
        end
    end
    return out
end

function FarmMonitor:exportStrategyDebug()
    local placeables = g_currentMission.placeableSystem ~= nil and g_currentMission.placeableSystem.placeables or {}
    if #placeables == 0 then return end
    FarmMonitor.strategyDebugExported = true
    local ok, err = pcall(function()
        FarmMonitor:writeJSON(FarmMonitor.paths.strategyDebug, FarmMonitor:collectStrategyDebug())
    end)
    if not ok then print("[FarmMonitor] strategy debug failed: " .. tostring(err)) end
end

-- One-shot diagnostic for the AI roads layer (aiRoadsDebug.json): the road
-- splines the AI system registered (aiSystem.roadSplines, which also holds
-- the traffic splines), each with its scene path, length and ends, so the
-- roads export does not rely on a guessed node name
-- (spec: docs/specs/2026-11-28-map-ai-roads-design.md).
local AI_DEBUG_MAX_SPLINES = 2000

local function aiDebugCall(fn, ...)
    if type(fn) ~= "function" then return nil end
    local ok, a, b, c = pcall(fn, ...)
    if ok then return a, b, c end
    return nil
end

local function aiDebugPath(node)
    local names = {}
    local n = node
    for _ = 1, 12 do
        if n == nil or n == 0 then break end
        table.insert(names, 1, aiDebugCall(getName, n) or "?")
        n = aiDebugCall(getParent, n)
    end
    return table.concat(names, "/")
end

local function aiDebugPoint(node, t)
    local x, y, z = aiDebugCall(getSplinePosition, node, t)
    if x == nil then return nil end
    return { x, y, z }
end

function FarmMonitor:collectAIRoadsDebug()
    local mission = g_currentMission
    local ai = mission.aiSystem
    local traffic = mission.trafficSystem
    local out = {
        hasAISystem       = ai ~= nil,
        aiSystemKeys      = ai ~= nil and FarmMonitor:dumpValue(ai, 1) or nil,
        trafficRootNode   = traffic ~= nil and traffic.rootNodeId or nil,
        trafficRootPath   = traffic ~= nil and traffic.rootNodeId ~= nil and aiDebugPath(traffic.rootNodeId) or nil,
        roadSplineCount   = 0,
        countsByParent    = {},
        splines           = FarmMonitor.arr(),
    }
    local list = ai ~= nil and ai.roadSplines or {}
    out.roadSplineCount = #list
    for i, node in ipairs(list) do
        local path = aiDebugPath(node)
        local parent = path:match("^(.*)/[^/]*$") or path
        out.countsByParent[parent] = (out.countsByParent[parent] or 0) + 1
        if i <= AI_DEBUG_MAX_SPLINES then
            table.insert(out.splines, {
                node        = node,
                path        = path,
                length      = aiDebugCall(getSplineLength, node),
                numCV       = aiDebugCall(getSplineNumOfCV, node),
                isAISpline  = aiDebugCall(getUserAttribute, node, "isAISpline"),
                startPos    = aiDebugPoint(node, 0),
                endPos      = aiDebugPoint(node, 1),
            })
        end
    end
    return out
end

function FarmMonitor:exportAIRoadsDebug()
    local ai = g_currentMission.aiSystem
    if ai == nil or ai.roadSplines == nil or #ai.roadSplines == 0 then return end
    FarmMonitor.aiRoadsDebugExported = true
    local ok, err = pcall(function()
        FarmMonitor:writeJSON(FarmMonitor.paths.aiRoadsDebug, FarmMonitor:collectAIRoadsDebug())
    end)
    if not ok then print("[FarmMonitor] AI roads debug failed: " .. tostring(err)) end
end

-- The class of a fruit's growth state through the game's own methods.
local CROP_MAX_STATES = 32

local function cropClass(ft, s)
    local function is(m) local fn = ft[m]; if type(fn) ~= "function" then return false end
        local ok, v = pcall(fn, ft, s); return ok and v == true end
    if s == 0 then return "empty" end
    if is("getIsWithered") then return "withered" end
    if is("getIsCut") then return "cut" end
    if is("getIsHarvestReady") then return "harvestReady" end
    if is("getIsPreparable") then return "preparation" end
    if is("getIsGrowing") then return "growing" end
    return "unknown"
end

local function cropFruitTypes()
    local m = g_fruitTypeManager
    if m == nil then return {} end
    if type(m.getFruitTypes) == "function" then
        local ok, list = pcall(m.getFruitTypes, m)
        if ok and type(list) == "table" then return list end
    end
    return m.fruitTypes or {}
end

-- cropStates.json, once per session: per fruit, its plane index in the crop
-- density map (densityMap_fruits.gdm, plane in bits 0-4), its growth state
-- count and the class of each state through the game's own methods. The
-- server classes the savegame's crop map per pixel with it.
function FarmMonitor:collectCropStates()
    local fruits = FarmMonitor.arr()
    for _, ft in pairs(cropFruitTypes()) do
        if type(ft) == "table" and type(ft.terrainDataPlaneIndex) == "number" then
            local classes = {}
            local n = ft.numStateChannels and (2 ^ ft.numStateChannels - 1) or (ft.numGrowthStates or 0) + 4
            for s = 0, math.min(n, CROP_MAX_STATES - 1) do classes[tostring(s)] = cropClass(ft, s) end
            table.insert(fruits, { name = ft.name, plane = ft.terrainDataPlaneIndex,
                numGrowthStates = ft.numGrowthStates, classes = classes })
        end
    end
    table.sort(fruits, function(a, b) return a.plane < b.plane end)
    return { fruits = fruits }
end

function FarmMonitor:exportCropStates()
    if next(cropFruitTypes()) == nil then return end
    FarmMonitor.cropStatesExported = true
    local ok, err = pcall(function()
        FarmMonitor:writeJSON(FarmMonitor.paths.cropStates, FarmMonitor:collectCropStates())
    end)
    if not ok then print("[FarmMonitor] crop states export failed: " .. tostring(err)) end
end

-- ---------------------------------------------------------------------------
-- Live crop state (spec: docs/specs/2026-11-30-map-crop-state-live-design.md).
-- While a dashboard shows the crop state layer (presence token cropLive),
-- the owned farmlands are read on a 1 m grid with the game's own fruit
-- lookup, at most 4 ms per frame, once per cropLiveInterval (10 s). Each cell
-- is packed as the savegame's crop map packs a pixel (plane | state << 7)
-- so the server classes it with the same tables; rows are run-length
-- coded into cropLive/crop.json, written once per full scan.
-- ---------------------------------------------------------------------------
FarmMonitor.CROP_LIVE_CELL      = 1
FarmMonitor.CROP_LIVE_BUDGET_MS = 4
FarmMonitor.cropLiveActive = false
FarmMonitor.cropLiveJob    = nil
FarmMonitor.cropLiveSince  = nil -- ms since the last scan started; nil: start at once

function FarmMonitor:cropLivePack(fruitIndex, state)
    if fruitIndex == nil or fruitIndex <= 0 then return 0 end
    local ft = g_fruitTypeManager:getFruitTypeByIndex(fruitIndex)
    local plane = ft ~= nil and ft.terrainDataPlaneIndex or nil
    if type(plane) ~= "number" or plane <= 0 or plane > 31 then return 0 end
    local s = math.max(0, math.min(15, math.floor(state or 0)))
    return plane + s * 128
end

-- "-" (not scanned) and packed values, as "v" or "v*n" runs.
function FarmMonitor.cropLiveRLE(values)
    local out, last, n = {}, nil, 0
    local function flush()
        if n > 0 then out[#out + 1] = n == 1 and tostring(last) or (tostring(last) .. "*" .. n) end
    end
    for _, v in ipairs(values) do
        if v == last then n = n + 1 else flush(); last, n = v, 1 end
    end
    flush()
    return table.concat(out, ",")
end

-- The cells to read: the 8 m blocks of the owned farmlands (the cached grid
-- of the player-made fields), grown by one block so the edges are covered.
-- Per block row, the merged spans of blocks, in cells.
function FarmMonitor:newCropLiveJob()
    local mission = g_currentMission
    if mission == nil or g_farmlandManager == nil or g_farmlandManager.getFarmlandIdAtWorldPosition == nil then return nil end
    local farmlands = ownedFarmlands(mission:getFarmId(), false)
    if #farmlands == 0 then return nil end
    local owned = {}
    for _, f in ipairs(farmlands) do owned[f.id] = true end
    local terrain = mission.terrainSize or 2048
    local half, block, cell = terrain / 2, FarmMonitor.PLAYER_FIELD_CELL, FarmMonitor.CROP_LIVE_CELL
    local nBlocks = math.floor(terrain / block)
    local set, minBx, maxBx, minBz, maxBz = {}, math.huge, -1, math.huge, -1
    for _, list in pairs(ownedFarmlandCells(farmlands)) do
        for _, c in ipairs(list) do
            local bx, bz = math.floor((c[1] + half) / block), math.floor((c[2] + half) / block)
            for dz = -1, 1 do
                for dx = -1, 1 do
                    local x, z = bx + dx, bz + dz
                    if x >= 0 and z >= 0 and x < nBlocks and z < nBlocks then
                        set[z] = set[z] or {}
                        set[z][x] = true
                        minBx, maxBx = math.min(minBx, x), math.max(maxBx, x)
                        minBz, maxBz = math.min(minBz, z), math.max(maxBz, z)
                    end
                end
            end
        end
    end
    if maxBx < 0 then return nil end
    local per = block / cell
    local spans = {}
    for bz, xs in pairs(set) do
        local list, x = {}, minBx
        while x <= maxBx do
            if xs[x] then
                local s = x
                while xs[x + 1] do x = x + 1 end
                list[#list + 1] = { s * per, (x + 1) * per - 1 }
            end
            x = x + 1
        end
        spans[bz] = list
    end
    return {
        owned = owned, spans = spans, per = per, half = half, cell = cell, terrain = terrain,
        size = math.floor(terrain / cell),
        x0 = minBx * per, z0 = minBz * per, w = (maxBx - minBx + 1) * per, h = (maxBz - minBz + 1) * per,
        j = 0, span = 1, x = nil, values = {}, rows = {},
        cells = 0, frames = 0, cpuMs = 0, maxFrameMs = 0, lastCellMs = 0, startedAt = getTimeSec(),
    }
end

-- Reads cells until the frame's budget is spent; true when the scan is done
-- (its files are then written). A frame stops before a cell when the time
-- spent plus the last cell's cost would pass the budget.
function FarmMonitor:stepCropLive(job)
    local t0 = getTimeSec()
    local prev, n = t0, 0
    local budget = FarmMonitor.CROP_LIVE_BUDGET_MS
    local fm = g_farmlandManager
    while job.j < job.h do
        local z = job.z0 + job.j
        local spans = job.spans[math.floor(z / job.per)] or {}
        local span = spans[job.span]
        if span == nil then
            for _ = #job.values + 1, job.w do job.values[#job.values + 1] = "-" end
            job.rows[#job.rows + 1] = FarmMonitor.cropLiveRLE(job.values)
            job.values, job.j, job.span, job.x = {}, job.j + 1, 1, nil
        else
            if job.x == nil then
                for _ = #job.values + 1, span[1] - job.x0 do job.values[#job.values + 1] = "-" end
                job.x = span[1]
            end
            if job.x > span[2] then
                job.span, job.x = job.span + 1, nil
            else
                local wx = -job.half + (job.x + 0.5) * job.cell
                local wz = -job.half + (z + 0.5) * job.cell
                local v = "-"
                if job.owned[fm:getFarmlandIdAtWorldPosition(wx, wz)] then
                    local now = getTimeSec()
                    if n > 0 and (now - t0) * 1000 + job.lastCellMs > budget then break end
                    local ft, gs = FSDensityMapUtil.getFruitTypeIndexAtWorldPos(wx, wz)
                    v = FarmMonitor:cropLivePack(ft, gs)
                    local after = getTimeSec()
                    job.lastCellMs = (after - now) * 1000
                    n, job.cells = n + 1, job.cells + 1
                end
                job.values[#job.values + 1] = v
                job.x = job.x + 1
            end
        end
    end
    local ms = (getTimeSec() - t0) * 1000
    job.frames, job.cpuMs, job.maxFrameMs = job.frames + 1, job.cpuMs + ms, math.max(job.maxFrameMs, ms)
    if job.j < job.h then return false end
    FarmMonitor:writeCropLive(job)
    return true
end

function FarmMonitor:writeCropLive(job)
    local dir = FarmMonitor.paths.cropLiveDir
    local sg = tostring(FarmMonitor.savegameId or "")
    local ok, err = pcall(function()
        if createFolder ~= nil then createFolder(dir) end
        local f = io.open(dir .. "crop.json", "w")
        if f == nil then error("cannot open crop.json") end
        f:write('{"savegameId":"', sg, '","terrainSize":', tostring(job.terrain), ',"cell":', tostring(job.cell),
            ',"size":', tostring(job.size), ',"x0":', tostring(job.x0), ',"z0":', tostring(job.z0),
            ',"w":', tostring(job.w), ',"h":', tostring(job.h), ',"rows":["', table.concat(job.rows, '","'), '"]}')
        f:close()
    end)
    if not ok then print("[FarmMonitor] crop live write failed: " .. tostring(err)) end
    pcall(function()
        FarmMonitor:writeJSON(dir .. "status.json", {
            savegameId = sg, cells = job.cells, frames = job.frames,
            cpuMs = MathUtil.round(job.cpuMs, 1), wallMs = MathUtil.round((getTimeSec() - job.startedAt) * 1000),
            usPerCell = job.cells > 0 and MathUtil.round(job.cpuMs * 1000 / job.cells, 1) or 0,
            maxFrameMs = MathUtil.round(job.maxFrameMs, 2), budgetMs = FarmMonitor.CROP_LIVE_BUDGET_MS,
            intervalMs = FarmMonitor.cropLiveInterval, cell = job.cell, ok = ok,
        })
    end)
end

-- A scan starts once per cropLiveInterval (10 s by default, optional
-- exportIntervals.cropLive#seconds), or right after the previous one when
-- that one took longer.
function FarmMonitor:tickCropLive(dt)
    if not FarmMonitor.cropLiveActive then
        FarmMonitor.cropLiveJob = nil
        return
    end
    if FarmMonitor.cropLiveSince ~= nil then FarmMonitor.cropLiveSince = FarmMonitor.cropLiveSince + dt end
    if FarmMonitor.cropLiveJob == nil then
        if FarmMonitor.cropLiveSince ~= nil and FarmMonitor.cropLiveSince < (FarmMonitor.cropLiveInterval or 10000) then return end
        FarmMonitor.cropLiveJob = FarmMonitor:newCropLiveJob()
        FarmMonitor.cropLiveSince = 0
        if FarmMonitor.cropLiveJob == nil then return end
    end
    local ok, done = pcall(FarmMonitor.stepCropLive, FarmMonitor, FarmMonitor.cropLiveJob)
    if not ok then print("[FarmMonitor] crop live scan failed: " .. tostring(done)) end
    if not ok or done then FarmMonitor.cropLiveJob = nil end
end

-- ---------------------------------------------------------------------------
-- Soil map dumps (spec: docs/specs/2026-11-30-map-soil-live-cadence-design.md).
-- A probe: while a dashboard shows soil layers (the soilScan.setLayers
-- union), their maps are saved whole into soilDump/ under the savegame's
-- file names, which the server decodes like the savegame's. One map per
-- frame, a cycle every soilDumpInterval (10 s), never during a game save,
-- each call timed into soilDump/status.json so a game run gives the costs.
-- ---------------------------------------------------------------------------
FarmMonitor.SOIL_DUMP_SLOW_MS     = 8      -- a map slower than this is backed off
FarmMonitor.SOIL_DUMP_BACKOFF_MS  = 60000
FarmMonitor.SOIL_DUMP_CALLBACK_MS = 5000   -- longest wait for a prepared save's callback
FarmMonitor.SOIL_DUMP_READBACK_MS = 2000   -- a dumped file's size is read this long after its save
FarmMonitor.soilDump = nil
-- Whether opening a dumped file in plain read mode leaves it whole: nil until
-- the session's probe (soilDump/probe.json) gives its verdict.
FarmMonitor.soilReadSafe = nil

-- The savegame's file of each soil layer; the info layers are bit vectors,
-- weeds and stones terrain data planes (density maps).
local SOIL_DUMP_MAPS = {
    { layer = "weed",   file = "densityMap_weed.gdm",               bitVector = false, system = "weedSystem" },
    { layer = "stone",  file = "densityMap_stones.gdm",             bitVector = false, system = "stoneSystem" },
    { layer = "plow",   file = "infoLayer_plowLevel.grle",          bitVector = true,  ground = "PLOW_LEVEL" },
    { layer = "spray",  file = "infoLayer_sprayLevel.grle",         bitVector = true,  ground = "SPRAY_LEVEL" },
    { layer = "lime",   file = "infoLayer_limeLevel.grle",          bitVector = true,  ground = "LIME_LEVEL" },
    { layer = "mulch",  file = "infoLayer_stubbleShredLevel.grle",  bitVector = true,  ground = "STUBBLE_SHRED_LEVEL" },
    { layer = "roller", file = "infoLayer_rollerLevel.grle",        bitVector = true,  ground = "ROLLER_LEVEL" },
}

-- The maps of the shown layers: map id, file and call. The ground system's
-- own list (getDensityMaps) says whether a map is a bit vector when it
-- lists the id; its file name is kept as engineFile when it differs.
function FarmMonitor:soilDumpTargets()
    local mission = g_currentMission
    local active = FarmMonitor.soilActiveLayers or {}
    local fgs = mission and mission.fieldGroundSystem
    local listed = {}
    if fgs ~= nil and fgs.getDensityMaps ~= nil then
        pcall(function()
            for _, dm in ipairs(fgs:getDensityMaps() or {}) do
                if dm.map ~= nil then listed[dm.map] = dm end
            end
        end)
    end
    local out = {}
    for _, d in ipairs(SOIL_DUMP_MAPS) do
        if active[d.layer] then
            local ok, id = pcall(function()
                if d.system ~= nil then
                    local sys = mission[d.system]
                    return sys ~= nil and sys:getDensityMapData() or nil
                end
                if fgs == nil or FieldDensityMap == nil then return nil end
                return fgs:getDensityMapData(FieldDensityMap[d.ground])
            end)
            if ok and id ~= nil then
                local t = { layer = d.layer, id = id, file = d.file, bitVector = d.bitVector }
                local dm = listed[id]
                if dm ~= nil then
                    if dm.isBitVector ~= nil then t.bitVector = dm.isBitVector == true end
                    local name = type(dm.filename) == "string" and dm.filename:match("[^/\\]+$") or nil
                    if name ~= nil and name ~= d.file then t.engineFile = name end
                end
                out[#out + 1] = t
            end
        end
    end
    return out
end

-- Whether the game is saving; a dump must not take the prepared save of a
-- map the game is saving. known is false when no savegame controller says.
local function gameIsSaving()
    local sc = g_savegameController or (g_currentMission and g_currentMission.savegameController)
    if type(sc) ~= "table" then return false, false end
    if sc.getIsSaving ~= nil then
        local ok, saving = pcall(sc.getIsSaving, sc)
        if ok then return saving == true, true end
    end
    if sc.isSavingGame ~= nil then return sc.isSavingGame == true, true end
    return false, false
end

local function msSince(t0) return MathUtil.round((getTimeSec() - t0) * 1000, 2) end

-- Length of a file read whole in plain read mode (a lower bound on Windows,
-- where text mode stops at a 0x1A byte); nil when it cannot be opened.
local function readBytes(path)
    local ok, n = pcall(function()
        local f = io.open(path, "r")
        if f == nil then return nil end
        local s = f:read("*a")
        f:close()
        return s ~= nil and #s or nil
    end)
    return ok and n or nil
end

-- Saves one map; for a prepared save the row stays open (ok = nil) until
-- its callback, onSoilDumpSaved.
function FarmMonitor:dumpSoilMap(t)
    local D = FarmMonitor.soilDump
    local path = FarmMonitor.paths.soilDumpDir .. t.file
    local row = { file = t.file, engineFile = t.engineFile, ok = false }
    local function timed(fn, ...)
        local t0 = getTimeSec()
        local ok, err = pcall(fn, ...)
        return ok, err, msSince(t0)
    end
    if t.bitVector then
        row.method = "bitVector"
        if saveBitVectorMapToFile == nil then
            row.error = "saveBitVectorMapToFile missing"
        else
            local ok, err, ms = timed(saveBitVectorMapToFile, t.id, path)
            row.ms, row.ok = ms, ok and err ~= false
            if not ok then row.error = tostring(err) end
        end
    else
        if prepareSaveDensityMapToFile ~= nil and savePreparedDensityMapToFile ~= nil then
            local t0 = getTimeSec()
            local ok, err, prepMs = timed(prepareSaveDensityMapToFile, t.id, path)
            if ok then
                local saveMs
                ok, err, saveMs = timed(savePreparedDensityMapToFile, t.id, "onSoilDumpSaved", FarmMonitor)
                if ok then
                    row.method, row.ok = "prepared", nil
                    row.prepareMs, row.saveMs, row.ms = prepMs, saveMs, msSince(t0)
                    D.pending = { row = row, path = path, t0 = t0, at = D.clock }
                    return row
                end
            end
            row.preparedError = tostring(err)
        end
        row.method = "sync"
        if saveDensityMapToFile == nil then
            row.error = "saveDensityMapToFile missing"
        else
            local ok, err, ms = timed(saveDensityMapToFile, t.id, path)
            row.ms, row.ok = ms, ok and err ~= false
            if not ok then row.error = tostring(err) end
        end
    end
    return row
end

-- The engine's callback of a prepared save.
function FarmMonitor:onSoilDumpSaved(success)
    local D = FarmMonitor.soilDump
    local p = D and D.pending
    if p == nil then return end
    p.row.ok = success ~= false
    if not p.row.ok then p.row.error = "save callback reported failure" end
    p.row.doneMs = msSince(p.t0)
    D.pending = nil
end

local function writeSoilDumpStatus(D, known)
    D.known = known
    local maps = {}
    for layer, row in pairs(D.rows) do maps[layer] = row end
    pcall(function()
        FarmMonitor:writeJSON(FarmMonitor.paths.soilDumpDir .. "status.json", {
            savegameId = tostring(FarmMonitor.savegameId or ""), intervalMs = FarmMonitor.soilDumpInterval,
            saveGuard = known, maps = maps,
        })
    end)
end

-- A map's call over SOIL_DUMP_SLOW_MS backs it off to one dump per 60 s.
local function settleSoilDumpRow(D, layer, row)
    local m = D.maps[layer] or {}
    D.maps[layer] = m
    m.backedOff = (row.ms or 0) > FarmMonitor.SOIL_DUMP_SLOW_MS
    row.backedOff = m.backedOff
    row.intervalMs = m.backedOff and FarmMonitor.SOIL_DUMP_BACKOFF_MS or FarmMonitor.soilDumpInterval
    m.intervalMs = row.intervalMs
    D.rows[layer] = row
    D.dumped = true
end

-- Reads back the size of the files saved SOIL_DUMP_READBACK_MS ago, never in
-- the frame of their save, and only once the probe has shown that a plain
-- read leaves the file whole; the status is rewritten with the bytes.
local function stepSoilReadBacks(D)
    local done = false
    for i = #D.readBacks, 1, -1 do
        local r = D.readBacks[i]
        if D.clock >= r.at then
            if r.row.ok == nil then
                r.at = D.clock + 1000 -- its prepared save has not called back yet
            else
                table.remove(D.readBacks, i)
                if r.row.ok then
                    if FarmMonitor.soilReadSafe == true then
                        r.row.bytes = readBytes(r.path)
                        r.row.readBack = "r"
                    elseif FarmMonitor.soilReadSafe == false then
                        r.row.readBack = "skipped: probe says reading truncates"
                    else
                        r.row.readBack = "skipped: probe has no verdict"
                    end
                    done = true
                end
            end
        end
    end
    if done and D.queue == nil and D.pending == nil then writeSoilDumpStatus(D, D.known) end
end

function FarmMonitor:tickSoilDump(dt)
    if next(FarmMonitor.soilActiveLayers or {}) == nil then
        FarmMonitor.soilDump = nil
        return
    end
    local D = FarmMonitor.soilDump
    if D == nil then
        D = { clock = 0, since = nil, queue = nil, pending = nil, maps = {}, rows = {}, readBacks = {} }
        FarmMonitor.soilDump = D
    end
    D.clock = D.clock + dt
    if D.since ~= nil then D.since = D.since + dt end
    if #D.readBacks > 0 then stepSoilReadBacks(D) end
    -- A prepared save in flight: wait for its callback, 5 s at most.
    if D.pending ~= nil then
        if D.clock - D.pending.at < FarmMonitor.SOIL_DUMP_CALLBACK_MS then return end
        D.pending.row.ok = false
        D.pending.row.error = "no callback within 5 s"
        D.pending = nil
    end
    local saving, known = gameIsSaving()
    if D.queue == nil then
        if saving then return end
        if D.since ~= nil and D.since < (FarmMonitor.soilDumpInterval or 10000) then return end
        D.since, D.cycleAt, D.queue, D.dumped = 0, D.clock, {}, false
        for _, t in ipairs(FarmMonitor:soilDumpTargets()) do
            local m = D.maps[t.layer]
            if m == nil or m.lastCycle == nil or D.cycleAt - m.lastCycle >= (m.intervalMs or FarmMonitor.soilDumpInterval) then
                D.queue[#D.queue + 1] = t
            end
        end
        if createFolder ~= nil and #D.queue > 0 then pcall(createFolder, FarmMonitor.paths.soilDumpDir) end
    end
    if #D.queue > 0 then
        if saving then return end
        local t = table.remove(D.queue, 1)
        local row = FarmMonitor:dumpSoilMap(t)
        D.maps[t.layer] = D.maps[t.layer] or {}
        D.maps[t.layer].lastCycle = D.cycleAt
        settleSoilDumpRow(D, t.layer, row)
        if row.ok ~= false then
            D.readBacks[#D.readBacks + 1] = { row = row, path = FarmMonitor.paths.soilDumpDir .. t.file,
                at = D.clock + FarmMonitor.SOIL_DUMP_READBACK_MS }
        end
        if D.pending ~= nil then return end
    end
    if #D.queue == 0 then
        if D.dumped then writeSoilDumpStatus(D, known) end
        D.queue = nil
    end
end

-- One-shot diagnostic of the shop catalogue (storeCatalogDebug.json): item
-- counts per category and three samples of every sowing or harvesting
-- category, each with its store item and its loaded specs, so that the
-- strategy's equipment-cost export reads fields seen in game (spec:
-- docs/specs/2026-11-28-strategy-equipment-cost-design.md).
local STORE_DEBUG_SAMPLES = 3

local function storeDebugWanted(category)
    local c = tostring(category or ""):upper()
    return c:find("SEEDER", 1, true) or c:find("PLANTER", 1, true) or c:find("HARVESTER", 1, true)
        or c:find("CUTTER", 1, true) or c:find("MOWER", 1, true)
end

function FarmMonitor:collectStoreCatalogDebug()
    local items = g_storeManager ~= nil and g_storeManager:getItems() or {}
    local d = { itemCount = #items, countsByCategory = {}, samples = {} }
    for _, item in ipairs(items) do
        local cat = tostring(item.categoryName or "?")
        d.countsByCategory[cat] = (d.countsByCategory[cat] or 0) + 1
        if storeDebugWanted(cat) then
            d.samples[cat] = d.samples[cat] or FarmMonitor.arr()
            if #d.samples[cat] < STORE_DEBUG_SAMPLES then
                if item.specs == nil and StoreItemUtil ~= nil and type(StoreItemUtil.loadSpecsFromXML) == "function" then
                    pcall(StoreItemUtil.loadSpecsFromXML, item)
                end
                table.insert(d.samples[cat], { item = FarmMonitor:dumpValue(item, 2), specs = FarmMonitor:dumpValue(item.specs, 3) })
            end
        end
    end
    return d
end

function FarmMonitor:exportStoreCatalogDebug()
    local placeables = g_currentMission.placeableSystem ~= nil and g_currentMission.placeableSystem.placeables or {}
    if #placeables == 0 then return end
    FarmMonitor.storeCatalogDebugExported = true
    local ok, err = pcall(function()
        FarmMonitor:writeJSON(FarmMonitor.paths.storeCatalogDebug, FarmMonitor:collectStoreCatalogDebug())
    end)
    if not ok then print("[FarmMonitor] store catalogue debug failed: " .. tostring(err)) end
end

-- Fill type names from a robot table, which holds either a list of indices
-- or a set {[index] = true}.
local function robotFillTypeNames(fillTypes)
    local names = FarmMonitor.arr()
    for k, v in pairs(fillTypes or {}) do
        local fillTypeIndex = (v == true) and k or v
        local name = type(fillTypeIndex) == "number" and g_fillTypeManager:getFillTypeNameByIndex(fillTypeIndex) or nil
        if name ~= nil then table.insert(names, name) end
    end
    table.sort(names)
    return names
end

-- Stock of a feeding robot, one entry per unloading spot (silage, hay,
-- straw, mineral feed…). Field names found with feedingRobotDebug.json.
function FarmMonitor:getFeedingRobotStock(placeable)
    local spec = placeable.spec_husbandryFeedingRobot
    local robot = spec ~= nil and spec.feedingRobot or nil
    if robot == nil or type(robot.unloadingSpots) ~= "table" then return nil end
    local stock = FarmMonitor.arr()
    for _, spot in ipairs(robot.unloadingSpots) do
        table.insert(stock, {
            fillTypes = robotFillTypeNames(spot.fillTypes),
            level     = MathUtil.round(spot.fillLevel or 0),
            capacity  = MathUtil.round(spot.capacity or 0),
        })
    end
    return stock
end

-- Share of each ingredient in the robot's mixing recipe (shares sum to 1).
function FarmMonitor:getFeedingRobotRecipe(placeable)
    local spec = placeable.spec_husbandryFeedingRobot
    local robot = spec ~= nil and spec.feedingRobot or nil
    local recipe = robot ~= nil and type(robot.robot) == "table" and robot.robot.recipe or nil
    if recipe == nil or type(recipe.ingredients) ~= "table" then return nil end
    local result = FarmMonitor.arr()
    for _, ingredient in ipairs(recipe.ingredients) do
        table.insert(result, {
            fillTypes = robotFillTypeNames(ingredient.fillTypes),
            ratio     = ingredient.ratio,
        })
    end
    return result
end

function FarmMonitor:getHusbandryClusters(placeable)
    local result = FarmMonitor.arr()
    local spec = placeable.spec_husbandryAnimals
    if spec == nil or spec.clusterSystem == nil then return result end
    for _, cluster in ipairs(spec.clusterSystem:getClusters()) do
        local subType = g_currentMission.animalSystem:getSubTypeByIndex(cluster.subTypeIndex)
        table.insert(result, {
            subType    = subType ~= nil and subType.name or nil,
            numAnimals = cluster:getNumAnimals(),
            age        = cluster:getAge(),
            health     = cluster.health,
        })
    end
    return result
end

-- ---------------------------------------------------------------------------
-- Command processing (file-based IPC: Go server → Lua mod)
-- ---------------------------------------------------------------------------

function FarmMonitor:processCommands()
    if not fileExists(FarmMonitor.paths.commandsXml) then return end

    local xmlId = loadXMLFile("FMCommands", FarmMonitor.paths.commandsXml)
    if xmlId == nil or xmlId == 0 then return end

    -- Delete file before processing (at-most-once semantics)
    deleteFile(FarmMonitor.paths.commandsXml)

    local count = getXMLInt(xmlId, "commands#count") or 0
    local processed = {}

    for i = 0, count - 1 do
        local base = string.format("commands.command(%d)", i)
        local cmd = {
            id       = getXMLString(xmlId, base .. "#id")       or "",
            cmd      = getXMLString(xmlId, base .. "#cmd")      or "",
            uniqueId = getXMLString(xmlId, base .. "#uniqueId") or "",
            netId    = getXMLString(xmlId, base .. "#netId")    or "",  -- NetworkUtil object ID (MP-safe vehicle lookup)
            fillType = getXMLString(xmlId, base .. "#fillType") or "",
            mode     = getXMLString(xmlId, base .. "#mode")     or "",
            amount   = getXMLString(xmlId, base .. "#amount")   or "",
            x        = getXMLString(xmlId, base .. "#x")        or "",
            y        = getXMLString(xmlId, base .. "#y")        or "",
            z        = getXMLString(xmlId, base .. "#z")        or "",
            marker1         = getXMLString(xmlId, base .. "#marker1")         or "",
            marker2         = getXMLString(xmlId, base .. "#marker2")         or "",
            objectInfoIndex = getXMLString(xmlId, base .. "#objectInfoIndex") or "",
            value           = getXMLString(xmlId, base .. "#value")           or "",
            setting         = getXMLString(xmlId, base .. "#setting")         or "",
            layers          = getXMLString(xmlId, base .. "#layers")          or "",  -- for soilScan.setLayers (comma-separated)
        }
        if cmd.cmd ~= "" then
            local ok, err = pcall(FarmMonitor.dispatchCommand, FarmMonitor, cmd)
            if ok then
                table.insert(processed, cmd.id)
            else
                print("[FarmMonitor] Command error (" .. tostring(cmd.cmd) .. "): " .. tostring(err))
            end
        end
    end

    local parts = {}
    for _, id in ipairs(processed) do
        table.insert(parts, '"' .. id .. '"')
    end
    local ack = io.open(FarmMonitor.paths.commandsAck, "w")
    if ack then
        ack:write('{"processed":[' .. table.concat(parts, ",") .. ']}')
        ack:close()
    end
end

function FarmMonitor:dispatchCommand(cmd)
    local handlers = {
        ["production.setOutputMode"]      = FarmMonitor.cmdSetProductionOutputMode,
        ["production.spawnPallets"]       = FarmMonitor.cmdSpawnPallets,
        ["objectStorage.eject"]           = FarmMonitor.cmdEjectObjectStorage,
        ["player.teleportToPlaceable"]    = FarmMonitor.cmdTeleportToPlaceable,
        ["vehicle.enter"]                 = FarmMonitor.cmdEnterVehicle,
        ["vehicle.teleport"]              = FarmMonitor.cmdTeleportToVehicle,
        ["autodrive.configure"]           = FarmMonitor.cmdAutoDriveConfigure,
        ["autodrive.startStop"]           = FarmMonitor.cmdAutoDriveStartStop,
        ["autodrive.nextTarget"]          = FarmMonitor.cmdAutoDriveNextTarget,
        ["autodrive.continue"]            = FarmMonitor.cmdAutoDriveContinue,
        ["autodrive.park"]                = FarmMonitor.cmdAutoDrivePark,
        ["autodrive.swapTargets"]         = FarmMonitor.cmdAutoDriveSwapTargets,
        ["autodrive.loopCounter"]         = FarmMonitor.cmdAutoDriveLoopCounter,
        ["autodrive.speedLimit"]          = FarmMonitor.cmdAutoDriveSpeedLimit,
        ["autodrive.fieldSpeedLimit"]     = FarmMonitor.cmdAutoDriveFieldSpeedLimit,
        ["autodrive.toggleLoadByFill"]    = FarmMonitor.cmdAutoDriveToggle,
        ["autodrive.toggleAutoUnload"]    = FarmMonitor.cmdAutoDriveToggle,
        ["autodrive.toggleAutoPickup"]    = FarmMonitor.cmdAutoDriveToggle,
        ["autodrive.toggleStartHelper"]   = FarmMonitor.cmdAutoDriveToggle,
        ["autodrive.toggleUsedHelper"]    = FarmMonitor.cmdAutoDriveToggle,
        ["autodrive.toggleFillType"]      = FarmMonitor.cmdAutoDriveToggleFillType,
        ["autodrive.setting"]             = FarmMonitor.cmdAutoDriveSetting,
        ["autodrive.pipeOffset"]          = FarmMonitor.cmdAutoDrivePipeOffset,
        ["autodrive.followDistance"]      = FarmMonitor.cmdAutoDriveFollowDistance,
        ["autodrive.unloadFillLevel"]     = FarmMonitor.cmdAutoDriveUnloadFillLevel,
        ["soilScan.setMode"]              = FarmMonitor.cmdSoilScanSetMode,
        ["soilScan.setLayers"]            = FarmMonitor.cmdSoilScanSetLayers,
        ["autodrive.cornerSpeed"]         = FarmMonitor.cmdAutoDriveCornerSpeed,
        ["autodrive.preCallLevel"]        = FarmMonitor.cmdAutoDrivePreCallLevel,
        ["autodrive.chaseSide"]           = FarmMonitor.cmdAutoDriveChaseSide,
    }
    local handler = handlers[cmd.cmd]
    if handler then
        handler(FarmMonitor, cmd)
    else
        print("[FarmMonitor] Unknown command: " .. tostring(cmd.cmd))
    end
end

function FarmMonitor:cmdSoilScanSetMode(cmd)
    local newMode = cmd.mode  -- "owned" oder "all"
    if newMode ~= "owned" and newMode ~= "all" then
        print("[FarmMonitor] soilScan.setMode: ungültiger Modus '" .. tostring(newMode) .. "'")
        return
    end
    if newMode == FarmMonitor.soilScanMode then return end  -- keine Änderung
    FarmMonitor.soilScanMode = newMode
    -- Maske neu bauen (res aus aktuellem State oder Default)
    local res = (FarmMonitor.soilState and FarmMonitor.soilState.res) or FarmMonitor.soilResolution or 128
    FarmMonitor.soilFieldMask = FarmMonitor:buildSoilFieldMask(res)
    -- Laufenden Scan-Zyklus neu starten damit neue Maske sofort greift
    FarmMonitor.soilState = nil
    print("[FarmMonitor] Soil-Scan Modus gesetzt: " .. newMode)
end

-- Setzt die Menge der gerade angezeigten Bodenlayer (Union aller Browser, vom Go-Server berechnet).
-- layers = kommaseparierte Liste (z.B. "weed,stone") oder leer = kein Layer aktiv.
function FarmMonitor:cmdSoilScanSetLayers(cmd)
    local valid = {
        weed = true, stone = true, plow = true, spray = true,
        lime = true, mulch = true, roller = true,
    }
    local newSet = {}
    local listStr = cmd.layers or ""
    local pfLive, cropLive = false, false
    for name in string.gmatch(listStr, "[^,]+") do
        name = name:gsub("%s", "")
        if valid[name] then newSet[name] = true end
        if name == "pfLive" then pfLive = true end
        if name == "cropLive" then cropLive = true end
    end
    -- cropLive too: a browser shows the crop state layer (live crop scan).
    if cropLive and not FarmMonitor.cropLiveActive then FarmMonitor.cropLiveSince = nil end
    FarmMonitor.cropLiveActive = cropLive
    if not cropLive then FarmMonitor.cropLiveJob = nil end
    -- pfLive rides on the same presence union: a browser shows PF data.
    if pfLive and not FarmMonitor.pfLiveActive then
        FarmMonitor.pfLiveTimer = FarmMonitor.pfLiveInterval -- export at the next tick
    end
    FarmMonitor.pfLiveActive = pfLive

    -- Vergleich mit aktuellem Set — nur bei Änderung neu starten
    local current = FarmMonitor.soilActiveLayers or {}
    local changed = false
    for k in pairs(newSet)  do if not current[k] then changed = true break end end
    if not changed then
        for k in pairs(current) do if not newSet[k] then changed = true break end end
    end
    if not changed then return end

    FarmMonitor.soilActiveLayers = newSet
    -- Laufenden Scan-Zyklus neu starten damit neue Layer-Auswahl sofort greift
    FarmMonitor.soilState = nil
    -- The dump probe starts a new cycle at once; a prepared save in flight is kept.
    if FarmMonitor.soilDump ~= nil then
        FarmMonitor.soilDump.queue = nil
        FarmMonitor.soilDump.since = nil
    end

    local names = {}
    for k in pairs(newSet) do names[#names + 1] = k end
    print("[FarmMonitor] Soil-Scan Layer gesetzt: " .. (next(newSet) and table.concat(names, ",") or "(keine)"))
end

-- ---------------------------------------------------------------------------
-- Live Precision Farming maps. The PF mod's maps are reachable through its
-- mod environment (found by a one-shot diagnostic on 2026-11-28); the engine writes each one
-- as a GRLE, under the savegame's file names, which the server reads like
-- the savegame's own. Only while a browser shows PF data (presence token
-- pfLive), timed, and spaced out when an export costs more than 20 ms.
-- Every 10 s, one map per frame (docs/specs/2026-11-30-map-soil-live-cadence-design.md).
-- ---------------------------------------------------------------------------
FarmMonitor.PF_LIVE_DEFAULT_MS = 10000
FarmMonitor.PF_LIVE_MAX_MS     = 600000
FarmMonitor.PF_LIVE_BUDGET_MS  = 20
FarmMonitor.pfLiveActive   = false
FarmMonitor.pfLiveInterval = FarmMonitor.PF_LIVE_DEFAULT_MS
FarmMonitor.pfLiveTimer    = 0
FarmMonitor.pfLiveExport   = nil -- the export in progress, one map per frame

local PF_LIVE_MAPS = {
    { key = "soilMap",     file = "precisionFarming_soilMap.grle" },
    { key = "pHMap",       file = "precisionFarming_phMap.grle" },
    { key = "nitrogenMap", file = "precisionFarming_nitrogenMap.grle" },
}

local function pfLiveObject()
    local ok, env = pcall(function() return _G["FS25_precisionFarming"] end)
    if not ok or type(env) ~= "table" then return nil end
    return type(env.g_precisionFarming) == "table" and env.g_precisionFarming or nil
end

-- Saves one PF map per call, so an export spreads over three frames; true
-- when the export is done (its status is then written).
function FarmMonitor:stepPFLive()
    local job = FarmMonitor.pfLiveExport
    if job == nil then
        local pf = pfLiveObject()
        job = { i = 0, total = 0, pf = pf, dir = FarmMonitor.paths.outputDir .. "pfLive/",
            status = { found = pf ~= nil, maps = {}, intervalMs = FarmMonitor.pfLiveInterval, backedOff = false } }
        FarmMonitor.pfLiveExport = job
        if pf ~= nil then createFolder(job.dir) end
    end
    local status = job.status
    if job.pf ~= nil and job.i < #PF_LIVE_MAPS then
        job.i = job.i + 1
        local m = PF_LIVE_MAPS[job.i]
        local map = job.pf[m.key]
        local handle = type(map) == "table" and map.bitVectorMap or nil
        local row = { ok = false }
        if type(handle) ~= "number" then
            row.error = "no bitVectorMap"
        elseif saveBitVectorMapToFile == nil then
            row.error = "saveBitVectorMapToFile missing"
        else
            local t0 = getTimeSec()
            local ok, err = pcall(saveBitVectorMapToFile, handle, job.dir .. m.file)
            row.ms = MathUtil.round((getTimeSec() - t0) * 1000)
            job.total = job.total + row.ms
            row.ok = ok and err ~= false
            if not ok then row.error = tostring(err) end
        end
        status.maps[m.key] = row
        if job.i < #PF_LIVE_MAPS then return false end
    end
    if job.pf ~= nil then
        status.totalMs = job.total
        if job.total > FarmMonitor.PF_LIVE_BUDGET_MS then
            FarmMonitor.pfLiveInterval = math.min(FarmMonitor.pfLiveInterval * 2, FarmMonitor.PF_LIVE_MAX_MS)
            status.backedOff = true
        end
    end
    FarmMonitor.pfLiveExport = nil
    pcall(function() FarmMonitor:writeJSON(job.dir .. "status.json", status) end)
    return true
end

function FarmMonitor:tickPFLive(dt)
    if not FarmMonitor.pfLiveActive then
        FarmMonitor.pfLiveExport = nil
        return
    end
    if FarmMonitor.pfLiveExport ~= nil then
        FarmMonitor:stepPFLive()
        return
    end
    FarmMonitor.pfLiveTimer = FarmMonitor.pfLiveTimer + dt
    if FarmMonitor.pfLiveTimer >= FarmMonitor.pfLiveInterval then
        FarmMonitor.pfLiveTimer = 0
        FarmMonitor:stepPFLive()
    end
end

-- ---------------------------------------------------------------------------
-- Soil dump probe, once per savegame session, into soilDump/probe.json.
-- The 0.4.16.50 dumps were 0 bytes while the PF maps were whole; the probe
-- separates the causes: the read-back (io.open "rb" + seek), the folder,
-- the spray map's handle (getDensityMapData versus getDensityMaps), and the
-- weed map's call (synchronous versus prepared). One engine call per frame.
-- The files whose name ends in _untouched, _data, _list, _sync or _prepared
-- are never opened by the mod: their size on disk is the engine's alone.
-- ---------------------------------------------------------------------------
FarmMonitor.SOIL_PROBE_DELAY_MS = 15000
FarmMonitor.soilProbe = nil        -- the probe in progress
FarmMonitor.soilProbeClock = 0     -- game time since the session started
FarmMonitor.soilProbeDoneFor = nil -- savegameId of the last finished probe

-- The read-back the dump used until 0.4.16.50, kept for the probe alone.
local function seekBytes(path)
    local out = {}
    local ok, err = pcall(function()
        local f, openErr = io.open(path, "rb")
        out.opened = f ~= nil
        if f == nil then out.openError = tostring(openErr); return end
        out.seekType = type(f.seek)
        out.bytes = f:seek("end")
        f:close()
    end)
    if not ok then out.error = tostring(err) end
    return out
end

local function probeHandles()
    local h, info = {}, {}
    local mission = g_currentMission
    local fgs = mission and mission.fieldGroundSystem
    local ok, err = pcall(function() h.sprayData = fgs:getDensityMapData(FieldDensityMap.SPRAY_LEVEL) end)
    if not ok then info.sprayDataError = tostring(err) end
    info.densityMaps = {}
    ok, err = pcall(function()
        for key, dm in pairs(fgs:getDensityMaps() or {}) do
            local name = type(dm.filename) == "string" and dm.filename or nil
            info.densityMaps[#info.densityMaps + 1] = { key = tostring(key), map = dm.map, filename = name,
                isBitVector = dm.isBitVector }
            if name ~= nil and name:find("sprayLevel", 1, true) then h.sprayList = dm.map end
        end
    end)
    if not ok then info.densityMapsError = tostring(err) end
    local pf = pfLiveObject()
    local pfMap = pf ~= nil and type(pf.soilMap) == "table" and pf.soilMap.bitVectorMap or nil
    h.known = pfMap or h.sprayData
    info.knownSource = pfMap ~= nil and "pf.soilMap" or "sprayData"
    ok, err = pcall(function() h.weed = mission.weedSystem:getDensityMapData() end)
    if not ok then info.weedError = tostring(err) end
    info.ids = { sprayData = h.sprayData, sprayList = h.sprayList, known = h.known, weed = h.weed }
    info.spraySameHandle = h.sprayData ~= nil and h.sprayData == h.sprayList
    if getBitVectorMapSize ~= nil and h.sprayData ~= nil then
        local okSize, w, hh = pcall(getBitVectorMapSize, h.sprayData)
        info.sprayDataBitVectorSize = okSize and { w, hh } or tostring(w)
    end
    if getDensityMapFilename ~= nil and h.weed ~= nil then
        local okName, name = pcall(getDensityMapFilename, h.weed)
        info.weedEngineFile = okName and name or tostring(name)
    end
    info.ioOpen = type(io) == "table" and type(io.open) or "none"
    return h, info
end

-- One save per step; `after` runs in the same frame, right after the save.
local function soilProbeSteps(h)
    local dir, pfDir = FarmMonitor.paths.soilDumpDir, FarmMonitor.paths.outputDir .. "pfLive/"
    return {
        { name = "known_untouched", fn = "bitVector", id = h.known, path = dir .. "probe_known_untouched.grle" },
        { name = "known_rb", fn = "bitVector", id = h.known, path = dir .. "probe_known_rb.grle",
            after = function(row, path) row.rb0 = seekBytes(path) end },
        { name = "known_r", fn = "bitVector", id = h.known, path = dir .. "probe_known_r.grle",
            after = function(row, path) row.r0 = readBytes(path) end },
        { name = "spray_data", fn = "bitVector", id = h.sprayData, path = dir .. "probe_spray_data.grle" },
        { name = "spray_data_pfLive", fn = "bitVector", id = h.sprayData, path = pfDir .. "probe_spray_data.grle" },
        { name = "spray_list", fn = "bitVector", id = h.sprayList, path = dir .. "probe_spray_list.grle" },
        { name = "weed_sync", fn = "sync", id = h.weed, path = dir .. "probe_weed_sync.gdm" },
        { name = "weed_prepared", fn = "prepared", id = h.weed, path = dir .. "probe_weed_prepared.gdm" },
    }
end

local function runSoilProbeStep(P, step)
    local row = { path = step.path, fn = step.fn, id = step.id }
    P.out.steps[step.name] = row
    if step.id == nil then row.error = "no handle"; return end
    local t0 = getTimeSec()
    local ok, ret
    if step.fn == "bitVector" then
        if saveBitVectorMapToFile == nil then row.error = "saveBitVectorMapToFile missing"; return end
        ok, ret = pcall(saveBitVectorMapToFile, step.id, step.path)
    elseif step.fn == "sync" then
        if saveDensityMapToFile == nil then row.error = "saveDensityMapToFile missing"; return end
        ok, ret = pcall(saveDensityMapToFile, step.id, step.path)
    else
        if prepareSaveDensityMapToFile == nil or savePreparedDensityMapToFile == nil then
            row.error = "prepared pair missing"; return
        end
        ok, ret = pcall(prepareSaveDensityMapToFile, step.id, step.path)
        if ok then
            P.pending = { row = row, t0 = t0, at = P.clock }
            P.inSaveCall = true
            ok, ret = pcall(savePreparedDensityMapToFile, step.id, "onSoilProbeSaved", FarmMonitor)
            P.inSaveCall = false
            if not ok then P.pending = nil end
        end
    end
    row.ms = msSince(t0)
    row.ok = ok
    row.ret = tostring(ret)
    if not ok then row.error = tostring(ret) end
    if ok and step.after ~= nil then step.after(row, step.path) end
end

function FarmMonitor:onSoilProbeSaved(success)
    local P = FarmMonitor.soilProbe
    local p = P and P.pending
    if p == nil then return end
    p.row.callback = tostring(success)
    p.row.callbackMs = msSince(p.t0)
    p.row.callbackInsideSaveCall = P.inSaveCall == true
    P.pending = nil
end

local function finishSoilProbe(P)
    local known = P.out.steps.known_r or {}
    local r0, r1, r5 = known.r0, P.out.r1, P.out.r5
    local verdict = P.out.verdict
    if r0 ~= nil and r0 > 0 and r1 ~= nil and r1 >= 0 and r5 ~= nil and r5 >= 0 then
        verdict.readSafe = r1 == r0 and r5 == r0
    end
    FarmMonitor.soilReadSafe = verdict.readSafe
    if verdict.readSafe == true and P.out.rbThenR ~= nil then
        verdict.rbTruncates = P.out.rbThenR == 0
    end
    P.out.savegameId = tostring(FarmMonitor.savegameId or "")
    pcall(function() FarmMonitor:writeJSON(FarmMonitor.paths.soilDumpDir .. "probe.json", P.out) end)
    FarmMonitor.soilProbeDoneFor = FarmMonitor.savegameId
    FarmMonitor.soilProbe = nil
end

-- Runs the probe; true while it runs (the soil dump then waits).
function FarmMonitor:tickSoilProbe(dt)
    FarmMonitor.soilProbeClock = (FarmMonitor.soilProbeClock or 0) + dt
    local P = FarmMonitor.soilProbe
    if P == nil then
        if FarmMonitor.savegameId == nil or FarmMonitor.soilProbeDoneFor == FarmMonitor.savegameId then return false end
        if FarmMonitor.soilProbeClock < FarmMonitor.SOIL_PROBE_DELAY_MS then return false end
        if FarmMonitor.soilDump ~= nil and FarmMonitor.soilDump.pending ~= nil then return false end
        if gameIsSaving() then return false end
        local h, info = probeHandles()
        P = { clock = 0, i = 0, steps = soilProbeSteps(h), out = { info = info, steps = {}, verdict = {} } }
        FarmMonitor.soilProbe = P
        if createFolder ~= nil then
            pcall(createFolder, FarmMonitor.paths.soilDumpDir)
            pcall(createFolder, FarmMonitor.paths.outputDir .. "pfLive/")
        end
        return true
    end
    P.clock = P.clock + dt
    if P.pending ~= nil then
        if P.clock - P.pending.at < FarmMonitor.SOIL_DUMP_CALLBACK_MS then return true end
        P.pending.row.callback = "none within 5 s"
        P.pending = nil
    end
    if P.i < #P.steps then
        if gameIsSaving() then return true end
        P.i = P.i + 1
        runSoilProbeStep(P, P.steps[P.i])
        if P.i == #P.steps then P.savedAt = P.clock end
        return true
    end
    local since = P.clock - (P.savedAt or 0)
    local dir = FarmMonitor.paths.soilDumpDir
    if P.out.r1 == nil and since >= 1000 then
        P.out.r1 = readBytes(dir .. "probe_known_r.grle") or -1
    end
    if since >= 5000 then
        P.out.r5 = readBytes(dir .. "probe_known_r.grle") or -1
        -- The rb file is read only when a plain read is known to keep a file whole.
        local r0 = (P.out.steps.known_r or {}).r0
        if r0 ~= nil and r0 > 0 and P.out.r1 == r0 and P.out.r5 == r0 then
            P.out.rbThenR = readBytes(dir .. "probe_known_rb.grle")
        end
        finishSoilProbe(P)
        return false
    end
    return true
end

function FarmMonitor:cmdSetProductionOutputMode(cmd)
    local modeMap = {
        keep    = ProductionPoint.OUTPUT_MODE.KEEP,
        sell    = ProductionPoint.OUTPUT_MODE.DIRECT_SELL,
        deliver = ProductionPoint.OUTPUT_MODE.AUTO_DELIVER,
        store   = ProductionPoint.OUTPUT_MODE.STORE,
    }
    local mode = modeMap[cmd.mode]
    if mode == nil then error("Unknown mode: " .. tostring(cmd.mode)) end

    local placeable = g_currentMission.placeableSystem:getPlaceableByUniqueId(cmd.uniqueId)
    if placeable == nil or placeable.spec_productionPoint == nil then
        error("Production placeable not found: " .. tostring(cmd.uniqueId))
    end

    local pp = placeable.spec_productionPoint.productionPoint
    local ft = g_fillTypeManager:getFillTypeByName(cmd.fillType)
    if ft == nil then error("FillType not found: " .. tostring(cmd.fillType)) end

    pp:setOutputDistributionMode(ft.index, mode)
    ProductionPointOutputModeEvent.sendEvent(pp, ft.index, mode, true)
end

function FarmMonitor:cmdTeleportToPlaceable(cmd)
    if g_localPlayer == nil then error("No local player (dedicated server?)") end
    -- Leave vehicle before teleporting (teleportTo has no effect while in a vehicle)
    if g_localPlayer.leaveVehicle ~= nil then
        pcall(function() g_localPlayer:leaveVehicle() end)
    end

    local x, y, z

    -- Loose pallets: coordinates sent directly in the command
    if cmd.x ~= "" and cmd.y ~= "" and cmd.z ~= "" then
        x = tonumber(cmd.x)
        y = tonumber(cmd.y)
        z = tonumber(cmd.z)
    else
        local placeable = g_currentMission.placeableSystem:getPlaceableByUniqueId(cmd.uniqueId)
        if placeable == nil then error("Placeable not found: " .. tostring(cmd.uniqueId)) end

        -- Use the in-game teleport node defined in the placeable's XML (entry point)
        if placeable.getHotspot ~= nil then
            local hotspot = placeable:getHotspot(1)
            if hotspot ~= nil and hotspot.getTeleportWorldPosition ~= nil then
                x, y, z = hotspot:getTeleportWorldPosition()
            end
        end

        -- Fallback: rootNode position + terrain height
        if x == nil and placeable.rootNode ~= nil then
            x, _, z = getWorldTranslation(placeable.rootNode)
            y = getTerrainHeightAtWorldPos(g_terrainNode, x, 0, z)
        end
    end

    if x == nil then error("Cannot determine teleport position for: " .. tostring(cmd.uniqueId)) end

    g_localPlayer:teleportTo(x, (y or 0) + 0.2, z)
end

function FarmMonitor:cmdEnterVehicle(cmd)
    if g_localPlayer == nil then error("No local player (dedicated server?)") end
    -- Find vehicle by rootNode id
    local targetId = cmd.uniqueId
    local vehicle = nil
    for _, v in pairs(g_currentMission.vehicleSystem.vehicles) do
        if v ~= nil and v.rootNode ~= nil and tostring(v.rootNode) == targetId then
            vehicle = v
            break
        end
    end
    if vehicle == nil then error("Vehicle not found: " .. tostring(targetId)) end
    -- Always enter the root vehicle of the attachment chain
    local rootVehicle = vehicle
    if vehicle.rootVehicle ~= nil then rootVehicle = vehicle.rootVehicle end
    g_localPlayer:requestToEnterVehicle(rootVehicle)
end

function FarmMonitor:cmdTeleportToVehicle(cmd)
    if g_localPlayer == nil then error("No local player (dedicated server?)") end
    -- Leave vehicle before teleporting
    if g_localPlayer.leaveVehicle ~= nil then
        pcall(function() g_localPlayer:leaveVehicle() end)
    end
    local targetId = cmd.uniqueId
    local vehicle = nil
    for _, v in pairs(g_currentMission.vehicleSystem.vehicles) do
        if v ~= nil and v.rootNode ~= nil and tostring(v.rootNode) == targetId then
            vehicle = v
            break
        end
    end
    if vehicle == nil then error("Vehicle not found: " .. tostring(targetId)) end

    local originX, originY, originZ = getWorldTranslation(vehicle.rootNode)
    local forwardX, forwardY, forwardZ = localDirectionToWorld(vehicle.rootNode, 0, 0, 1)
    -- Normalize forward vector
    local len = math.sqrt(forwardX*forwardX + forwardY*forwardY + forwardZ*forwardZ)
    if len > 0.0001 then
        forwardX, forwardY, forwardZ = forwardX/len, forwardY/len, forwardZ/len
    else
        forwardX, forwardY, forwardZ = 0, 0, 1
    end
    -- Teleport 6m in front of the vehicle
    local targetX = originX + forwardX * 6
    local targetZ = originZ + forwardZ * 6
    local targetY = getTerrainHeightAtWorldPos(g_terrainNode, targetX, 0, targetZ) + 0.2
    g_localPlayer:teleportTo(targetX, targetY, targetZ)
end

function FarmMonitor:cmdSpawnPallets(cmd)
    if not g_modIsLoaded["FS25_ProductionStorageControl"] then
        error("FS25_ProductionStorageControl not loaded")
    end

    -- Resolve pp on the caller's side (client or server) — getUniqueId() always
    -- matches getPlaceableByUniqueId() on the SAME process.
    local placeable = g_currentMission.placeableSystem:getPlaceableByUniqueId(cmd.uniqueId)
    if placeable == nil or placeable.spec_productionPoint == nil then
        error("Production not found: " .. tostring(cmd.uniqueId))
    end

    local pp = placeable.spec_productionPoint.productionPoint
    if pp.palletSpawner == nil then error("No pallet spawner on production") end

    local ft = g_fillTypeManager:getFillTypeByName(cmd.fillType)
    if ft == nil then error("FillType not found: " .. tostring(cmd.fillType)) end

    if FarmMonitor.palletInfoCache == nil then FarmMonitor:buildPalletInfoCache() end
    local info = FarmMonitor.palletInfoCache[ft.index]
    if info == nil then error("No pallet info for fillType: " .. tostring(cmd.fillType)) end

    local amount = math.max(1, math.floor(tonumber(cmd.amount) or 1))
    local available = pp:getFillLevel(ft.index)
    local maxP = math.floor(available / info.capacity)
    if (available - maxP * info.capacity) >= 1 then maxP = maxP + 1 end
    amount = math.min(amount, maxP)
    if amount <= 0 then error("Nothing to spawn for fillType: " .. tostring(cmd.fillType)) end

    local farmId        = g_currentMission:getFarmId()
    local pendingLiters = info.capacity * amount

    -- Pure MP-client: forward pp via NetworkUtil.writeNodeObject — same approach
    -- as PSC's own event. Avoids getPlaceableByUniqueId() on the server (which
    -- fails on Dedicated Servers because client uniqueIds don't resolve there).
    if g_server == nil and g_client ~= nil then
        local conn = g_client:getServerConnection()
        if conn then
            conn:sendEvent(FarmMonitorSpawnPalletsEvent.new(
                pp, farmId, ft.index, pendingLiters,
                info.width, info.height, info.length,
                info.capacity, info.customEnvironment, amount
            ))
            print("[FarmMonitor] production.spawnPallets forwarded to server via FarmMonitorSpawnPalletsEvent")
        end
        return
    end

    -- Server / SP / listen-server host: call directly
    local palletFilename = ft.pallets and ft.pallets[info.customEnvironment]
    print(string.format("[FarmMonitor] spawnPallets: ft=%s env=%s file=%s amount=%d pendingL=%.0f",
        cmd.fillType, tostring(info.customEnvironment), tostring(palletFilename), amount, pendingLiters))

    pp:ReceiveSpawnEvent(
        farmId, ft.index, pendingLiters,
        info.width, info.height, info.length,
        info.capacity, 1, info.customEnvironment,
        nil, amount, 0, 0, 0
    )
    print("[FarmMonitor] spawnPallets: ReceiveSpawnEvent called, spawnQueue=" .. tostring(pp.palletSpawner and #pp.palletSpawner.spawnQueue or "nil"))
end


-- ---------------------------------------------------------------------------
-- Object Storage commands
-- ---------------------------------------------------------------------------

function FarmMonitor:cmdEjectObjectStorage(cmd)
    local placeable = g_currentMission.placeableSystem:getPlaceableByUniqueId(cmd.uniqueId)
    if placeable == nil or placeable.spec_objectStorage == nil then
        error("Object storage not found: " .. tostring(cmd.uniqueId))
    end

    local objectInfoIndex = tonumber(cmd.objectInfoIndex)
    if objectInfoIndex == nil or objectInfoIndex < 1 then
        error("Invalid objectInfoIndex: " .. tostring(cmd.objectInfoIndex))
    end

    local objInfos = placeable.spec_objectStorage.objectInfos
    local objInfo  = objInfos and objInfos[objectInfoIndex]
    if objInfo == nil then
        error("objectInfoIndex out of range: " .. tostring(objectInfoIndex))
    end

    local available = #(objInfo.objects or {})
    local amount    = math.min(math.max(1, math.floor(tonumber(cmd.amount) or 1)), available)
    if amount <= 0 then
        error("Nothing to eject at objectInfoIndex: " .. tostring(objectInfoIndex))
    end

    if g_currentMission.isServer then
        placeable.spec_objectStorage:removeAbstractObjectsFromStorage(objectInfoIndex, amount, nil)
    else
        local ok, err = pcall(function()
            g_client:getServerConnection():sendEvent(
                PlaceableObjectStorageUnloadEvent.new(placeable, objectInfoIndex, amount)
            )
        end)
        if not ok then
            error("Failed to send PlaceableObjectStorageUnloadEvent: " .. tostring(err))
        end
    end
end

-- ---------------------------------------------------------------------------
-- AutoDrive commands
-- ---------------------------------------------------------------------------

-- Returns the FS25 network-synchronised object ID for a vehicle as a string,
-- or nil if unavailable (NetworkUtil not present or vehicle not registered).
-- This ID is identical on all processes (client, server, dedicated server).
function FarmMonitor:getNetworkId(vehicle)
    if NetworkUtil == nil or vehicle == nil then return nil end
    local ok, nid = pcall(NetworkUtil.getObjectId, vehicle)
    if ok and nid ~= nil and nid ~= 0 then
        return tostring(nid)
    end
    return nil
end

-- Fallback lookup by rootNode handle (string). Only reliable in SP where
-- client and server are the same process. Kept for backward compatibility.
function FarmMonitor:findVehicleByNodeId(nodeId)
    for _, v in pairs(g_currentMission.vehicleSystem.vehicles) do
        if v ~= nil and v.rootNode ~= nil and tostring(v.rootNode) == nodeId then
            return v
        end
    end
    return nil
end

-- Resolves a vehicle from an IPC command using a two-stage strategy:
--   1. NetworkUtil.getObject(cmd.netId)  — MP-safe: works in SP + all MP scenarios
--   2. rootNode iteration (cmd.uniqueId) — SP-only fallback if netId unavailable
-- Always use this instead of findVehicleByNodeId for commands that may be
-- forwarded to the server via FarmMonitorADCommandEvent.
function FarmMonitor:resolveVehicle(cmd)
    if cmd.netId ~= nil and cmd.netId ~= "" and NetworkUtil ~= nil then
        local ok, obj = pcall(NetworkUtil.getObject, tonumber(cmd.netId))
        if ok and obj ~= nil then return obj end
    end
    return FarmMonitor:findVehicleByNodeId(cmd.uniqueId)
end

function FarmMonitor:cmdAutoDriveConfigure(cmd)
    if not (g_modIsLoaded and g_modIsLoaded["FS25_AutoDrive"]) then
        error("AutoDrive not loaded")
    end

    -- MP-Client: forward to server via network event.
    -- On the client, direct AutoDrive API calls (sm:setMode, sm:setFirstMarker, …)
    -- are overwritten by the next server→client sync. The server must execute them.
    -- Guard: g_server == nil means we are a pure client (not SP, not listen-server host).
    if g_server == nil and g_client ~= nil then
        local serverConn = g_client:getServerConnection()
        if serverConn ~= nil then
            serverConn:sendEvent(FarmMonitorADCommandEvent.new(cmd))
            print("[FarmMonitor] AD configure forwarded to server via FarmMonitorADCommandEvent")
        else
            error("No server connection available to forward AD configure command")
        end
        return
    end

    -- SP / listen-server host / dedicated-server-side execution:
    -- resolveVehicle() uses netId (NetworkUtil) first, rootNode as fallback.
    local vehicle = FarmMonitor:resolveVehicle(cmd)
    if vehicle == nil or vehicle.ad == nil or vehicle.ad.stateModule == nil then
        error("Vehicle not found or has no AutoDrive: uniqueId=" .. tostring(cmd.uniqueId) .. " netId=" .. tostring(cmd.netId))
    end
    local sm = vehicle.ad.stateModule

    print("[FarmMonitor] AD configure: mode=" .. tostring(cmd.mode) .. " marker1=" .. tostring(cmd.marker1) .. " marker2=" .. tostring(cmd.marker2) .. " fillType=" .. tostring(cmd.fillType))

    if cmd.mode ~= "" then
        local modeNum = tonumber(cmd.mode)
        if modeNum then
            sm:setMode(modeNum)
            print("[FarmMonitor] AD setMode(" .. modeNum .. ") → getMode=" .. tostring(sm:getMode()))
        end
    end
    if cmd.marker1 ~= "" then
        local mid = tonumber(cmd.marker1)
        if mid then
            sm:setFirstMarker(mid)
            local m = sm.firstMarker
            print("[FarmMonitor] AD setFirstMarker(" .. mid .. ") → firstMarker=" .. tostring(m and m.name or "nil"))
        end
    end
    if cmd.marker2 ~= "" then
        local mid = tonumber(cmd.marker2)
        if mid then
            sm:setSecondMarker(mid)
            local m = sm.secondMarker
            print("[FarmMonitor] AD setSecondMarker(" .. mid .. ") → secondMarker=" .. tostring(m and m.name or "nil"))
        end
    end
    if cmd.fillType ~= "" then
        local ft = g_fillTypeManager:getFillTypeByName(cmd.fillType)
        if ft then
            sm:setFillType(ft.index)
            print("[FarmMonitor] AD setFillType(" .. cmd.fillType .. ")")
        end
    end
end

function FarmMonitor:cmdAutoDriveStartStop(cmd)
    if not (g_modIsLoaded and g_modIsLoaded["FS25_AutoDrive"]) then
        error("AutoDrive not loaded")
    end

    -- MP-Client: forward to server (same reason as cmdAutoDriveConfigure above)
    if g_server == nil and g_client ~= nil then
        local serverConn = g_client:getServerConnection()
        if serverConn ~= nil then
            serverConn:sendEvent(FarmMonitorADCommandEvent.new(cmd))
            print("[FarmMonitor] AD startStop forwarded to server via FarmMonitorADCommandEvent")
        else
            error("No server connection available to forward AD startStop command")
        end
        return
    end

    local vehicle = FarmMonitor:resolveVehicle(cmd)
    if vehicle == nil or vehicle.ad == nil or vehicle.ad.stateModule == nil then
        error("Vehicle not found or has no AutoDrive: uniqueId=" .. tostring(cmd.uniqueId) .. " netId=" .. tostring(cmd.netId))
    end
    local sm = vehicle.ad.stateModule
    print("[FarmMonitor] AD startStop: action=" .. tostring(cmd.mode) .. " isActive=" .. tostring(sm:isActive()) .. " isServer=" .. tostring(vehicle.isServer))
    if cmd.mode == "start" then
        local currentMode = sm:getCurrentMode()
        print("[FarmMonitor] AD start: isActive=" .. tostring(sm:isActive()) .. " mode=" .. tostring(sm:getMode()) .. " firstMarker=" .. tostring(sm.firstMarker and sm.firstMarker.name or "nil"))
        -- DriveToMode:start() ruft startAutoDrive() intern selbst auf — nicht vorher aufrufen
        if not sm:isActive() then
            currentMode:start()
            print("[FarmMonitor] AD mode:start() called")
        else
            print("[FarmMonitor] AD already active, stopping first then restarting")
            vehicle:stopAutoDrive()
            currentMode:start()
            print("[FarmMonitor] AD stopped and restarted")
        end
    else
        if sm:isActive() then
            vehicle:stopAutoDrive()
            print("[FarmMonitor] AD stopAutoDrive() called")
        end
    end
end

function FarmMonitor:cmdAutoDriveNextTarget(cmd)
    if not (g_modIsLoaded and g_modIsLoaded["FS25_AutoDrive"]) then
        error("AutoDrive not loaded")
    end

    if g_server == nil and g_client ~= nil then
        local serverConn = g_client:getServerConnection()
        if serverConn ~= nil then
            serverConn:sendEvent(FarmMonitorADCommandEvent.new(cmd))
            print("[FarmMonitor] AD nextTarget forwarded to server")
        else
            error("No server connection available")
        end
        return
    end

    local vehicle = FarmMonitor:resolveVehicle(cmd)
    if vehicle == nil or vehicle.ad == nil or vehicle.ad.stateModule == nil then
        error("Vehicle not found or has no AutoDrive: uniqueId=" .. tostring(cmd.uniqueId))
    end
    local sm = vehicle.ad.stateModule
    print("[FarmMonitor] AD nextTarget: isActive=" .. tostring(sm:isActive()) .. " mode=" .. tostring(sm:getMode()))

    local ok, err = pcall(function()
        sm:getCurrentMode():nextTarget()
    end)
    if not ok then
        print("[FarmMonitor] AD nextTarget mode:nextTarget() failed: " .. tostring(err))
        local ok2, err2 = pcall(function() vehicle:adNextTarget() end)
        if not ok2 then
            error("autodrive.nextTarget not supported: " .. tostring(err2))
        end
    end
end

-- Shared prologue for all AD commands.
-- - Raises if AutoDrive not loaded.
-- - On a pure MP-client (no g_server): forwards the command to the server via
--   FarmMonitorADCommandEvent and returns false — caller must return immediately.
-- - On SP / listen-server host / dedicated-server-side execution: returns true.
-- Note: dedicated server never reaches here via the dashboard (no g_localPlayer),
--       but CAN receive commands forwarded from connected clients.
function FarmMonitor:adBegin(cmd)
    if not (g_modIsLoaded and g_modIsLoaded["FS25_AutoDrive"]) then
        error("AutoDrive not loaded")
    end
    if g_server == nil and g_client ~= nil then
        local conn = g_client:getServerConnection()
        if conn == nil then error("No server connection available") end
        conn:sendEvent(FarmMonitorADCommandEvent.new(cmd))
        print("[FarmMonitor] AD command '" .. tostring(cmd.cmd) .. "' forwarded to server via FarmMonitorADCommandEvent")
        return false
    end
    return true
end

function FarmMonitor:cmdAutoDriveContinue(cmd)
    if not FarmMonitor:adBegin(cmd) then return end
    local vehicle = FarmMonitor:resolveVehicle(cmd)
    if vehicle == nil or vehicle.ad == nil or vehicle.ad.stateModule == nil then
        error("Vehicle not found or has no AutoDrive: " .. tostring(cmd.uniqueId))
    end
    local sm = vehicle.ad.stateModule
    local ok, err = pcall(function() sm:getCurrentMode():continue() end)
    if not ok then error("autodrive.continue failed: " .. tostring(err)) end
    print("[FarmMonitor] AD continue() called")
end

function FarmMonitor:cmdAutoDrivePark(cmd)
    if not FarmMonitor:adBegin(cmd) then return end
    local vehicle = FarmMonitor:resolveVehicle(cmd)
    if vehicle == nil or vehicle.ad == nil or vehicle.ad.stateModule == nil then
        error("Vehicle not found or has no AutoDrive: " .. tostring(cmd.uniqueId))
    end
    local sm = vehicle.ad.stateModule
    if sm.getParkDestinationAtJobFinished == nil then
        error("getParkDestinationAtJobFinished not available in this AD version")
    end
    local parkDest = sm:getParkDestinationAtJobFinished()
    if parkDest == nil or parkDest < 0 then
        error("No park destination configured for this vehicle")
    end
    sm:setFirstMarker(parkDest)
    sm:setMode(1)  -- DriveTO
    if sm:isActive() then vehicle:stopAutoDrive() end
    sm:getCurrentMode():start()
    print("[FarmMonitor] AD park: driving to marker " .. tostring(parkDest))
end

function FarmMonitor:cmdAutoDriveSwapTargets(cmd)
    if not FarmMonitor:adBegin(cmd) then return end
    local vehicle = FarmMonitor:resolveVehicle(cmd)
    if vehicle == nil or vehicle.ad == nil or vehicle.ad.stateModule == nil then
        error("Vehicle not found or has no AutoDrive: " .. tostring(cmd.uniqueId))
    end
    local sm = vehicle.ad.stateModule
    local m1 = sm.firstMarker
    local m2 = sm.secondMarker
    if m1 == nil or m2 == nil then
        error("Both markers must be set before swapping")
    end
    local id1 = m1.markerIndex
    local id2 = m2.markerIndex
    sm:setFirstMarker(id2)
    sm:setSecondMarker(id1)
    print("[FarmMonitor] AD swapTargets: " .. tostring(m1.name) .. " ↔ " .. tostring(m2.name))
end

function FarmMonitor:cmdAutoDriveLoopCounter(cmd)
    if not FarmMonitor:adBegin(cmd) then return end
    local vehicle = FarmMonitor:resolveVehicle(cmd)
    if vehicle == nil or vehicle.ad == nil or vehicle.ad.stateModule == nil then
        error("Vehicle not found or has no AutoDrive: " .. tostring(cmd.uniqueId))
    end
    local sm = vehicle.ad.stateModule
    if sm.getLoopCounter == nil or sm.changeLoopCounter == nil then
        error("Loop counter API not available in this AD version")
    end
    local target = tonumber(cmd.value)
    if target == nil then error("Invalid loop counter value: " .. tostring(cmd.value)) end
    target = math.max(0, math.min(99, math.floor(target)))
    local current = sm:getLoopCounter() or 0
    local delta = target - current
    if delta ~= 0 then
        local increment = delta > 0
        for i = 1, math.abs(delta) do
            sm:changeLoopCounter(increment, false)
        end
    end
    print("[FarmMonitor] AD loopCounter: " .. tostring(current) .. " → " .. tostring(target))
end

function FarmMonitor:cmdAutoDriveSpeedLimit(cmd)
    if not FarmMonitor:adBegin(cmd) then return end
    local vehicle = FarmMonitor:resolveVehicle(cmd)
    if vehicle == nil or vehicle.ad == nil or vehicle.ad.stateModule == nil then
        error("Vehicle not found or has no AutoDrive: " .. tostring(cmd.uniqueId))
    end
    local sm = vehicle.ad.stateModule
    if sm.getSpeedLimit == nil or sm.increaseSpeedLimit == nil then
        error("Speed limit API not available in this AD version")
    end
    local target = tonumber(cmd.value)
    if target == nil then error("Invalid speed limit: " .. tostring(cmd.value)) end
    target = math.max(2, math.floor(target))
    local maxIter = 200
    local i = 0
    while sm:getSpeedLimit() < target and i < maxIter do
        sm:increaseSpeedLimit(); i = i + 1
    end
    while sm:getSpeedLimit() > target and i < maxIter do
        sm:decreaseSpeedLimit(); i = i + 1
    end
    print("[FarmMonitor] AD speedLimit → " .. tostring(target) .. " km/h (iter=" .. i .. ")")
end

function FarmMonitor:cmdAutoDriveFieldSpeedLimit(cmd)
    if not FarmMonitor:adBegin(cmd) then return end
    local vehicle = FarmMonitor:resolveVehicle(cmd)
    if vehicle == nil or vehicle.ad == nil or vehicle.ad.stateModule == nil then
        error("Vehicle not found or has no AutoDrive: " .. tostring(cmd.uniqueId))
    end
    local sm = vehicle.ad.stateModule
    if sm.getFieldSpeedLimit == nil or sm.increaseFieldSpeedLimit == nil then
        error("Field speed limit API not available in this AD version")
    end
    local target = tonumber(cmd.value)
    if target == nil then error("Invalid field speed limit: " .. tostring(cmd.value)) end
    target = math.max(2, math.floor(target))
    local maxIter = 200
    local i = 0
    while sm:getFieldSpeedLimit() < target and i < maxIter do
        sm:increaseFieldSpeedLimit(); i = i + 1
    end
    while sm:getFieldSpeedLimit() > target and i < maxIter do
        sm:decreaseFieldSpeedLimit(); i = i + 1
    end
    print("[FarmMonitor] AD fieldSpeedLimit → " .. tostring(target) .. " km/h (iter=" .. i .. ")")
end

-- Handles all five toggle commands — cmd.cmd determines which toggle to apply.
function FarmMonitor:cmdAutoDriveToggle(cmd)
    if not FarmMonitor:adBegin(cmd) then return end
    local vehicle = FarmMonitor:resolveVehicle(cmd)
    if vehicle == nil or vehicle.ad == nil or vehicle.ad.stateModule == nil then
        error("Vehicle not found or has no AutoDrive: " .. tostring(cmd.uniqueId))
    end
    local sm = vehicle.ad.stateModule
    local toggles = {
        ["autodrive.toggleLoadByFill"]  = "toggleLoadByFillLevel",
        ["autodrive.toggleAutoUnload"]  = "toggleAutomaticUnloadTarget",
        ["autodrive.toggleAutoPickup"]  = "toggleAutomaticPickupTarget",
        ["autodrive.toggleStartHelper"] = "toggleStartHelper",
        ["autodrive.toggleUsedHelper"]  = "toggleUsedHelper",
    }
    local methodName = toggles[cmd.cmd]
    if methodName == nil then error("Unknown toggle command: " .. tostring(cmd.cmd)) end
    if sm[methodName] == nil then
        error("Toggle method '" .. methodName .. "' not available in this AD version")
    end
    local ok, err = pcall(sm[methodName], sm)
    if not ok then error("Toggle failed: " .. tostring(err)) end
    print("[FarmMonitor] AD toggle: " .. methodName .. "()")
end

function FarmMonitor:cmdAutoDriveToggleFillType(cmd)
    -- Routes via adBegin() → FarmMonitorADCommandEvent on MP-client, direct on server/SP.
    -- toggleFillTypeSelection raises dirty flags → propagates to all clients automatically.
    if not FarmMonitor:adBegin(cmd) then return end
    local vehicle = FarmMonitor:resolveVehicle(cmd)
    if vehicle == nil or vehicle.ad == nil or vehicle.ad.stateModule == nil then
        error("Vehicle not found or has no AutoDrive: " .. tostring(cmd.uniqueId))
    end
    if cmd.fillType == nil or cmd.fillType == "" then
        error("Missing fillType for autodrive.toggleFillType command")
    end
    local ft = g_fillTypeManager:getFillTypeByName(cmd.fillType)
    if ft == nil then
        error("Unknown fillType: " .. tostring(cmd.fillType))
    end
    local sm = vehicle.ad.stateModule
    local ok, err = pcall(sm.toggleFillTypeSelection, sm, ft.index)
    if not ok then error("toggleFillTypeSelection failed: " .. tostring(err)) end
    print("[FarmMonitor] AD toggleFillType: " .. cmd.fillType .. " (idx=" .. tostring(ft.index) .. ")")
end

function FarmMonitor:cmdAutoDriveSetting(cmd)
    if not (g_modIsLoaded and g_modIsLoaded["FS25_AutoDrive"]) then
        error("AutoDrive not loaded")
    end
    local settingName = cmd.setting
    if settingName == nil or settingName == "" then
        error("Missing setting name in autodrive.setting command")
    end
    local valueIndex = tonumber(cmd.value)
    if valueIndex == nil then
        error("Invalid value index for setting '" .. settingName .. "': " .. tostring(cmd.value))
    end

    -- Pure MP-client: follow exactly the same path AutoDrive itself uses.
    -- AutoDrive's own flow is: client sets value locally → sends AutoDriveUpdateSettingsEvent
    -- to server → server applies + broadcasts to all clients.
    -- We replicate this exactly so the DS processes and syncs the change correctly.
    if g_server == nil and g_client ~= nil then
        local vehicle = FarmMonitor:resolveVehicle(cmd)
        if vehicle == nil or vehicle.ad == nil or vehicle.ad.settings == nil then
            error("Vehicle not found or has no AutoDrive settings")
        end
        local s = vehicle.ad.settings[settingName]
        if s == nil then error("Unknown AD setting: " .. tostring(settingName)) end
        if s.values == nil or s.values[valueIndex] == nil then
            error("Value index " .. valueIndex .. " out of range for setting '" .. settingName .. "'")
        end
        -- 1. Apply locally on client (instant feedback, same as AD does)
        s.current = valueIndex
        s.new     = valueIndex
        -- 2. Send to server via AutoDrive's own event — server will apply + broadcast back to all clients
        local ok_ev, err_ev = pcall(function()
            AutoDriveUpdateSettingsEvent.sendEvent(vehicle)
        end)
        if ok_ev then
            print("[FarmMonitor] AD setting (client→AD-event→server): " .. settingName .. " = index " .. valueIndex)
        else
            -- Fallback: send via FarmMonitorADCommandEvent so server at least sets the value
            print("[FarmMonitor] AD setting AutoDriveUpdateSettingsEvent failed (" .. tostring(err_ev) .. "), using FarmMonitorADCommandEvent fallback")
            local conn = g_client:getServerConnection()
            if conn then conn:sendEvent(FarmMonitorADCommandEvent.new(cmd)) end
        end
        return
    end

    -- SP / listen-server host / DS-side execution (via FarmMonitorADCommandEvent fallback):
    local vehicle = FarmMonitor:resolveVehicle(cmd)
    if vehicle == nil or vehicle.ad == nil or vehicle.ad.settings == nil then
        error("Vehicle not found or has no AutoDrive settings: " .. tostring(cmd.uniqueId))
    end
    local s = vehicle.ad.settings[settingName]
    if s == nil then error("Unknown AD setting: " .. tostring(settingName)) end
    if s.values == nil or s.values[valueIndex] == nil then
        error("Value index " .. valueIndex .. " out of range for setting '" .. settingName .. "'")
    end
    s.current = valueIndex
    s.new     = valueIndex
    -- Broadcast to all clients (only reached in SP or as fallback)
    pcall(function()
        if AutoDriveUpdateSettingsEvent ~= nil then
            g_server:broadcastEvent(AutoDriveUpdateSettingsEvent.new(vehicle))
        end
    end)
    print("[FarmMonitor] AD setting: " .. settingName .. " = index " .. valueIndex)
end

function FarmMonitor:cmdAutoDrivePipeOffset(cmd)
    cmd.setting = "pipeOffset"
    FarmMonitor:cmdAutoDriveSetting(cmd)
end

function FarmMonitor:cmdAutoDriveFollowDistance(cmd)
    cmd.setting = "followDistance"
    FarmMonitor:cmdAutoDriveSetting(cmd)
end

function FarmMonitor:cmdAutoDriveUnloadFillLevel(cmd)
    cmd.setting = "unloadFillLevel"
    FarmMonitor:cmdAutoDriveSetting(cmd)
end

function FarmMonitor:cmdAutoDriveCornerSpeed(cmd)
    cmd.setting = "cornerSpeed"
    FarmMonitor:cmdAutoDriveSetting(cmd)
end

function FarmMonitor:cmdAutoDrivePreCallLevel(cmd)
    cmd.setting = "preCallLevel"
    FarmMonitor:cmdAutoDriveSetting(cmd)
end

function FarmMonitor:cmdAutoDriveChaseSide(cmd)
    cmd.setting = "chaseSide"
    FarmMonitor:cmdAutoDriveSetting(cmd)
end

-- ---------------------------------------------------------------------------
-- Generic helpers
-- ---------------------------------------------------------------------------

function FarmMonitor:readFillLevels(storage)
    local contents = FarmMonitor.arr()
    if storage.fillLevels == nil then return contents end
    for fillTypeId, level in pairs(storage.fillLevels) do
        if level > 0 then
            table.insert(contents, {
                fillType = g_fillTypeManager:getFillTypeNameByIndex(fillTypeId) or "UNKNOWN",
                title    = FarmMonitor:fillTypeTitle(fillTypeId),
                level    = MathUtil.round(level),
            })
        end
    end
    return contents
end

function FarmMonitor:fillTypeTitle(fillTypeId)
    local ft = g_fillTypeManager:getFillTypeByIndex(fillTypeId)
    if ft ~= nil then return ft.title or ft.name or "?" end
    return "?"
end

function FarmMonitor:placeableName(placeable)
    if placeable.getName ~= nil then
        return placeable:getName() or "?"
    end
    return "?"
end

-- ---------------------------------------------------------------------------
-- AI roads (aiRoads.json, spec: docs/specs/2026-11-28-map-ai-roads-design.md)
-- Every spline of aiSystem.roadSplines, written once per session: the map's
-- AI splines, the ones placeables add, and the traffic splines the AI system
-- also registers. Points every 2 m, as "x,z x,z ..." to keep the file small.
-- ---------------------------------------------------------------------------
local AI_ROADS_STEP_M = 2

local function roundTenth(v)
    return math.floor(v * 10 + 0.5) / 10
end

-- The scene path of a node and the set of its ancestors.
local function aiRoadAncestry(node)
    local names, ancestors = {}, {}
    local n = node
    for _ = 1, 16 do
        if n == nil or n == 0 then break end
        table.insert(names, 1, getName(n))
        ancestors[n] = true
        n = getParent(n)
    end
    return table.concat(names, "/"), ancestors
end

local function aiRoadPoints(node, length)
    local steps = math.max(1, math.ceil(length / AI_ROADS_STEP_M))
    local parts = {}
    for i = 0, steps do
        local x, _, z = getSplinePosition(node, i / steps)
        parts[#parts + 1] = string.format("%g,%g", roundTenth(x), roundTenth(z))
    end
    return table.concat(parts, " ")
end

function FarmMonitor:collectAIRoads()
    local mission = g_currentMission
    local trafficRoot = mission.trafficSystem ~= nil and mission.trafficSystem.rootNodeId or nil
    local placeableRoots = {}
    for _, p in ipairs(mission.placeableSystem ~= nil and mission.placeableSystem.placeables or {}) do
        if p.rootNode ~= nil then placeableRoots[p.rootNode] = true end
    end
    local splines = FarmMonitor.arr()
    for _, node in ipairs(mission.aiSystem.roadSplines) do
        local ok, entry = pcall(function()
            local path, ancestors = aiRoadAncestry(node)
            local kind = "map"
            if trafficRoot ~= nil and ancestors[trafficRoot] then
                kind = "traffic"
            else
                for root in pairs(placeableRoots) do
                    if ancestors[root] then kind = "placeable" break end
                end
            end
            local length = getSplineLength(node)
            return FarmMonitor.obj(
                "id", #splines + 1, "name", getName(node), "kind", kind, "path", path,
                "length", roundTenth(length), "points", aiRoadPoints(node, length))
        end)
        if ok then table.insert(splines, entry) end
    end
    return FarmMonitor.obj(
        "savegameId", FarmMonitor.savegameId,
        "mapId", mission.missionInfo ~= nil and mission.missionInfo.mapId or nil,
        "splines", splines)
end

function FarmMonitor:exportAIRoads()
    local ai = g_currentMission.aiSystem
    if ai == nil or ai.roadSplines == nil or #ai.roadSplines == 0 then return end
    FarmMonitor.aiRoadsExported = true
    local ok, err = pcall(function()
        FarmMonitor:writeJSON(FarmMonitor.paths.aiRoads, FarmMonitor:collectAIRoads())
    end)
    if not ok then print("[FarmMonitor] AI roads export failed: " .. tostring(err)) end
end

-- ---------------------------------------------------------------------------
-- JSON encoder  (pretty-printed, ordered objects via __order)
-- ---------------------------------------------------------------------------

-- Use arr() to create a table that always serialises as a JSON array (even when empty).
function FarmMonitor.arr(t)
    t = t or {}
    t.__isArray = true
    return t
end

-- ── Game workers (spec docs/specs/2026-11-29-worker-done-signal-design.md) ──
-- AISystem:stopJobInternal publishes MessageType.AI_JOB_STOPPED with the job
-- and its AIMessage; the message class says why the worker stopped.
FarmMonitor.aiStops = setmetatable({}, { __mode = "k" })   -- vehicle → { reason, worker, job, seq }; a sold vehicle is forgotten
FarmMonitor.aiStopSeq = 0

local AI_STOP_REASONS = {
    { "AIMessageSuccessFinishedJob", "finished" },
    { "AIMessageSuccessSiloEmpty", "siloEmpty" },
    { "AIMessageSuccessStoppedByUser", "stoppedByUser" },
    { "AIMessageErrorOutOfFuel", "outOfFuel" },
    { "AIMessageErrorOutOfFill", "outOfFill" },
    { "AIMessageErrorOutOfMoney", "outOfMoney" },
    { "AIMessageErrorGraintankIsFull", "grainTankFull" },
    { "AIMessageErrorBlockedByObject", "blocked" },
    { "AIMessageErrorVehicleBroken", "vehicleBroken" },
    { "AIMessageErrorNotReachable", "notReachable" },
    { "AIMessageErrorFieldNotReady", "fieldNotReady" },
    { "AIMessageErrorUnloadingStationFull", "unloadingFull" },
    { "AIMessageErrorPalletsFull", "palletsFull" },
}

local AI_JOB_KINDS = {
    { "AIJobFieldWork", "fieldWork" }, { "AIJobGoTo", "goTo" }, { "AIJobBaleFinder", "baleFinder" },
    { "AIJobConveyor", "conveyor" }, { "AIJobDeliver", "deliver" },
}

-- The first class of `list` that `object` is an instance of, or `fallback`.
local function classKey(object, list, fallback)
    if type(object) ~= "table" or type(object.isa) ~= "function" then return fallback end
    for _, entry in ipairs(list) do
        local cls = _G[entry[1]]
        if cls ~= nil then
            local ok, yes = pcall(object.isa, object, cls)
            if ok and yes then return entry[2] end
        end
    end
    return fallback
end

function FarmMonitor.aiStopReason(aiMessage) return classKey(aiMessage, AI_STOP_REASONS, "unknown") end
function FarmMonitor.aiJobKind(job) return classKey(job, AI_JOB_KINDS, "other") end

local function jobVehicle(job)
    if type(job) ~= "table" or job.vehicleParameter == nil then return nil end
    local ok, v = pcall(function() return job.vehicleParameter:getVehicle() end)
    return ok and v or nil
end

local function jobHelper(job)
    if type(job) ~= "table" or job.getHelperName == nil then return nil end
    local ok, name = pcall(job.getHelperName, job)
    return ok and name or nil
end

function FarmMonitor:onAIJobStopped(job, aiMessage)
    local vehicle = jobVehicle(job)
    if vehicle == nil then return end
    FarmMonitor.aiStopSeq = FarmMonitor.aiStopSeq + 1
    FarmMonitor.aiStops[vehicle] = { reason = FarmMonitor.aiStopReason(aiMessage), worker = jobHelper(job),
        job = FarmMonitor.aiJobKind(job), seq = FarmMonitor.aiStopSeq }
end

-- The worker driving `vehicle` and its job kind, from the AI system's active jobs.
function FarmMonitor.workerOf(vehicle)
    local ai = g_currentMission ~= nil and g_currentMission.aiSystem or nil
    if ai == nil or type(ai.activeJobs) ~= "table" then return nil end
    for _, job in ipairs(ai.activeJobs) do
        if jobVehicle(job) == vehicle then return jobHelper(job), FarmMonitor.aiJobKind(job) end
    end
    return nil
end

function FarmMonitor.aiStopObj(stop)
    if stop == nil then return nil end
    return FarmMonitor.obj("reason", stop.reason, "worker", stop.worker, "job", stop.job, "seq", stop.seq)
end

-- Use obj() to build an object with guaranteed key order:
--   obj("name","Foo", "level",100, "capacity",200)
function FarmMonitor.obj(...)
    local t   = {}
    local ord = {}
    local n   = select('#', ...)   -- count ALL args including nils (Lua 5.1 safe)
    for i = 1, n, 2 do
        local k = select(i, ...)
        local v = select(i + 1, ...)
        t[k] = v
        table.insert(ord, k)
    end
    t.__order = ord
    return t
end

function FarmMonitor:encodeJSON(value, indent)
    indent = indent or 0
    local pad    = string.rep("    ", indent)
    local padIn  = string.rep("    ", indent + 1)
    local t      = type(value)

    if value == nil then
        return "null"
    elseif t == "boolean" then
        return value and "true" or "false"
    elseif t == "number" then
        -- NaN and infinities have no JSON form.
        if value ~= value or value == math.huge or value == -math.huge then return "null" end
        -- Integers are written in full. %.0f rather than %d: on Windows a C
        -- long is 32 bits, so %d would overflow above 2^31.
        if value == math.floor(value) and math.abs(value) < 2 ^ 53 then
            return string.format("%.0f", value)
        end
        -- 14 significant digits keep cents and prices without float noise.
        return string.format("%.14g", value)
    elseif t == "string" then
        local escaped = value
            :gsub('\\', '\\\\')
            :gsub('"',  '\\"')
            :gsub('\n', '\\n')
            :gsub('\r', '\\r')
            :gsub('\t', '\\t')
        return '"' .. escaped .. '"'
    elseif t == "table" then
        -- Ordered object (has __order key)
        if value.__order ~= nil then
            local parts = {}
            for _, k in ipairs(value.__order) do
                local v   = value[k]
                local key = '"' .. tostring(k) .. '"'
                table.insert(parts, padIn .. key .. ": " .. FarmMonitor:encodeJSON(v, indent + 1))
            end
            if #parts == 0 then return "{}" end
            return "{\n" .. table.concat(parts, ",\n") .. "\n" .. pad .. "}"
        end

        -- Plain array (explicit marker or non-empty numeric table)
        local isArray = (value.__isArray == true) or (#value > 0)
        if isArray and value.__isArray == nil then
            for k, _ in pairs(value) do
                if type(k) ~= "number" then isArray = false break end
            end
        end

        if isArray then
            local parts = {}
            for _, v in ipairs(value) do
                table.insert(parts, padIn .. FarmMonitor:encodeJSON(v, indent + 1))
            end
            if #parts == 0 then return "[]" end
            return "[\n" .. table.concat(parts, ",\n") .. "\n" .. pad .. "]"
        else
            -- Unordered object (fallback)
            local parts = {}
            for k, v in pairs(value) do
                if k ~= "__order" then
                    local key = '"' .. tostring(k) .. '"'
                    table.insert(parts, padIn .. key .. ": " .. FarmMonitor:encodeJSON(v, indent + 1))
                end
            end
            if #parts == 0 then return "{}" end
            table.sort(parts)
            return "{\n" .. table.concat(parts, ",\n") .. "\n" .. pad .. "}"
        end
    else
        return '"[' .. t .. ']"'
    end
end
