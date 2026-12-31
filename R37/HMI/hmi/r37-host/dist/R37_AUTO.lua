local function module0()
-- R3.7 AUTO START PULSE | OFFLINE | returns the local service without starting it
-- design e1a0b6b05e17ccb5191be7426e1959e0b52826ec07244686dbed6d7822f9e0d5
-- Generated before the literal alias calls. During an attached session each
-- output is read back from its own alias in the same scan.
-- The delivery source rejects unbound writes, including legacy calls.
local r37_io, r37_port, r37_level, r37_hold, r37_master
local function r37_finite(v)
    return type(v)=="number" and v==v and math.abs(v)<math.huge
end
local function r37_writeable()
    return r37_io ~= nil and r37_io.current()
end
local function r37_receipt(bank,reader,value,...)
    local n=select("#",...)
    if not r37_io then return false end
    local io=r37_io
    local profile=io[bank]
    -- Bind only on a normal transaction with exact readback. No probe
    -- writes, retries, coercion of nil, numeric master status or false.
    local actual
    if n==0 then actual="void"
    elseif n==1 and (...)==true then actual="true"
    elseif n==1 and bank~="M" and (...)==1 then actual="one" end
    if not actual or not io.current() or (profile~="detect" and actual~=profile) then return io.invalid() end
    local function confirm(...)
        return select("#",...)==1 and (...)==value
    end
    if type(reader)~="function" or not confirm(reader()) or not io.current() or io[bank]~=profile then return io.invalid() end
    if profile=="detect" then io[bank]=actual end
    return true
end

-- R3.7 M31 | offline integration source, no executable entry point.

-- No startup action, motion, cabinet write or safety release.

local function r36_ok(...) return r37_receipt("M",r37_master,r37_level,...) end
-- Process subset of the generated M31 map. No lamp or cabinet output aliases.
-- Shared data: 0.1.0-rc.23 / fd26d46cdb2bc23d41874e210aa2ed4791e793a7

local M31_DI_COUNT = 32
local M31_DO_COUNT = 16
local M31_DI_SAFETY_DIAGNOSTIC = 0

-- Zero-based Modbus coil addresses.
local DO_GRIPPER_CLOSE = 0
local DO_CLAMP_CLOSE = 1
local DO_CHECK_VALVE_2_FEED = 2
local DO_CHECK_VALVE_PRESS = 5
local DO_CHECK_VALVE_FEED = 6
local DO_GLUE_TRIGGER = 7

local function m31_write_owned(port, level)
    -- Only the six process outputs in the R37 route contract are owned here.
    if port~=DO_GRIPPER_CLOSE and port~=DO_CLAMP_CLOSE and port~=DO_CHECK_VALVE_2_FEED
        and port~=DO_CHECK_VALVE_PRESS and port~=DO_CHECK_VALVE_FEED and port~=DO_GLUE_TRIGGER then return false end
    if not r37_writeable() then return false end
    r37_port,r37_level=port,level
    if port == DO_GRIPPER_CLOSE then if not r36_ok(ModbusMasterWriteDO(Modbus_0,M31_DO_0,1,{level})) then return false end return true end
    if port == DO_CLAMP_CLOSE then if not r36_ok(ModbusMasterWriteDO(Modbus_0,M31_DO_1,1,{level})) then return false end return true end
    if port == DO_CHECK_VALVE_2_FEED then if not r36_ok(ModbusMasterWriteDO(Modbus_0,M31_DO_2,1,{level})) then return false end return true end
    if port == DO_CHECK_VALVE_PRESS then if not r36_ok(ModbusMasterWriteDO(Modbus_0,M31_DO_5,1,{level})) then return false end return true end
    if port == DO_CHECK_VALVE_FEED then if not r36_ok(ModbusMasterWriteDO(Modbus_0,M31_DO_6,1,{level})) then return false end return true end
    if port == DO_GLUE_TRIGGER then if not r36_ok(ModbusMasterWriteDO(Modbus_0,M31_DO_7,1,{level})) then return false end return true end
    return false
end


-- Zero-based Modbus discrete-input addresses.
local DI_CHECK_VALVE_PICK_PRESENT = 1
local DI_GRIPPER_OPEN = 2
local DI_GRIPPER_FILTER_POSITION = 3
local DI_GRIPPER_CHECK_VALVE_POSITION = 4
local DI_FILTER_CLAMP_OPEN = 5
local DI_FILTER_CLAMP_CLOSED = 6
local DI_PRESS_HOME = 7
local DI_PRESS_INSERTED = 8
local DI_CHECK_VALVE_GATE_OPEN = 9
local DI_CHECK_VALVE_GATE_CLOSED = 10
local DI_AIR_PRESSURE_OK = 11
local DI_DRYING_POSITION_OCCUPIED = 12
local DI_CHECK_VALVE_2_GATE_OPEN = 13
local DI_CHECK_VALVE_2_GATE_CLOSED = 14
local DI_CHECK_VALVE_2_STOCK_PRESENT = 15
local DI_FILTER_DISPENSER_1_PRESENT = 16
local DI_FILTER_DISPENSER_2_PRESENT = 17
local DI_FILTER_DISPENSER_3_PRESENT = 18
local DI_FILTER_DISPENSER_4_PRESENT = 19
local DI_FILTER_DISPENSER_5_PRESENT = 20
local DI_FILTER_DISPENSER_6_PRESENT = 21

local FILTER_DISPENSER_INPUTS = {
    DI_FILTER_DISPENSER_1_PRESENT,
    DI_FILTER_DISPENSER_2_PRESENT,
    DI_FILTER_DISPENSER_3_PRESENT,
    DI_FILTER_DISPENSER_4_PRESENT,
    DI_FILTER_DISPENSER_5_PRESENT,
    DI_FILTER_DISPENSER_6_PRESENT,
}


-- M31_DO_n are WebApp aliases at zero-based addresses. The generated writer
-- is the only ModbusMasterWriteDO call site. No bank writes or output shadow.
local function m31_read_inputs()
    local di = {ModbusMasterReadDI(Modbus_0,M31_DI_0,32)}
    if #di ~= M31_DI_COUNT then return nil end
    for index = 1, M31_DI_COUNT do
        if di[index] ~= 0 and di[index] ~= 1 then return nil end
    end
    return di
end

local function m31_read_outputs()
    local coils = {ModbusMasterReadDO(Modbus_0,M31_DO_0,16)}
    if #coils ~= M31_DO_COUNT then return nil end
    for index = 1, M31_DO_COUNT do
        if coils[index] ~= 0 and coils[index] ~= 1 then return nil end
    end
    return coils
end

r37_master=function()
    local bits=m31_read_outputs()
    if bits then return bits[r37_port+1] end
end
local function set_output(port, active)
    if type(port) ~= "number" or type(active) ~= "boolean" then return false end
    local level = active and 1 or 0
    if not m31_write_owned(port, level) then return false end
    local coils = m31_read_outputs()
    return coils ~= nil and coils[port + 1] == level
end

-- I/O boundaries from R37_ALL_VM.lua SHA256 149f32f60d1b74512babba684d719e9a146ca8307fdcdcaca0d8b271a2104380
local R36_TABLE_SHA="0156c359e59e7a2712836b0cf8cc3c0c1052256dc869b627d3b5ae75de981016"
local R36_TABLE_NAME="point_table_R37_ALL_VM.db"
local R36_VM_SHA="149f32f60d1b74512babba684d719e9a146ca8307fdcdcaca0d8b271a2104380"
local READBACK_DO_ACCESS_REQUEST=10
local READBACK_DO_NEW_START=11
local READBACK_DO_MONITORED_RESET=13
local READBACK_DO_ROBOT_POWER=15
local R36_PROCESS_PORTS={[DO_GRIPPER_CLOSE]=true,[DO_CLAMP_CLOSE]=true,[DO_CHECK_VALVE_2_FEED]=true,[DO_CHECK_VALVE_PRESS]=true,[DO_CHECK_VALVE_FEED]=true,[DO_GLUE_TRIGGER]=true}
local R36_PAIRS={{2,3,4},{5,6},{7,8},{9,10},{13,14}}
local R36_INITIAL={{"check",DI_AIR_PRESSURE_OK,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_CHECK_VALVE_GATE_OPEN,0},{"check",DI_CHECK_VALVE_GATE_CLOSED,1},{"check",DI_CHECK_VALVE_2_GATE_OPEN,0},{"check",DI_CHECK_VALVE_2_GATE_CLOSED,1},{"check",DI_DRYING_POSITION_OCCUPIED,0}}
local R36_ROUTES={{},{},{},{},{},{}}
R36_ROUTES[1][1]={
  {edge="1",state=40,moves=2,hold=0,path={{"PTP","R37P002",40,120},{"PTP","R37P003",40,-1}},before={},after={}},
  {edge="2",state=50,moves=1,hold=0,path={{"Lin","R37P004",10,-1}},before={},after={}},
  {edge="3",state=50,moves=1,hold=0,path={{"Lin","R37P005",10,-1}},before={},after={}},
  {edge="4",state=50,moves=1,hold=0,path={{"Lin","R37P003",10,-1}},before={},after={{"check",DI_FILTER_DISPENSER_1_PRESENT,1}}},
  {edge="5",state=60,moves=3,hold=0,path={{"PTP","R37P006",40,120},{"PTP","R37P007",40,-1},{"Lin","R37P008",10,-1}},before={{"check",DI_FILTER_DISPENSER_1_PRESENT,1},{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="6",state=70,moves=4,hold=0,path={{"Lin","R37P009",10,-1},{"PTP","R37P010",40,60},{"PTP","R37P011",40,-1},{"Lin","R37P012",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="C1V1withdraw",state=80,moves=1,hold=0,path={{"Lin","R37P106",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_CLAMP_CLOSE,1},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}}},
  {edge="C1V1approach",state=90,moves=3,hold=0,path={{"PTP","R37P107",40,120},{"PTP","R37P108",40,-1},{"Lin","R37P058",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"check",DI_CHECK_VALVE_PICK_PRESENT,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_CHECK_VALVE_GATE_OPEN,0},{"check",DI_CHECK_VALVE_GATE_CLOSED,1},{"write",DO_CHECK_VALVE_FEED,1},{"check",DI_CHECK_VALVE_GATE_OPEN,1},{"check",DI_CHECK_VALVE_GATE_CLOSED,0},{"check",DI_CHECK_VALVE_PICK_PRESENT,1}},after={{"settle",150},{"check",DI_CHECK_VALVE_PICK_PRESENT,1},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="39",state=100,moves=4,hold=0,path={{"Lin","R37P059",10,-1},{"PTP","R37P060",40,120},{"PTP","R37P061",40,-1},{"Lin","R37P062",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_CHECK_VALVE_FEED,0},{"check",DI_CHECK_VALVE_GATE_OPEN,0},{"check",DI_CHECK_VALVE_GATE_CLOSED,1},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="40",state=100,moves=1,hold=0,path={{"Lin","R37P063",10,-1}},before={},after={}},
  {edge="41",state=100,moves=1,hold=0,path={{"Lin","R37P064",10,-1}},before={},after={}},
  {edge="42",state=100,moves=0,hold=300,path={},before={{"check",DI_GRIPPER_OPEN,1}},after={{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="43",state=100,moves=1,hold=0,path={{"Lin","R37P063",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={}},
  {edge="44",state=110,moves=2,hold=0,path={{"PTP","R37P065",40,-1},{"Lin","R37P066",10,-1}},before={},after={}},
  {edge="45",state=110,moves=1,hold=0,path={{"PTP","R37P067",20,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1},{"settle",150},{"write",DO_GLUE_TRIGGER,1}},after={{"settle",150},{"write",DO_GLUE_TRIGGER,0}}},
  {edge="46",state=120,moves=3,hold=0,path={{"Lin","R37P068",10,-1},{"PTP","R37P069",40,120},{"PTP","R37P070",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={}},
  {edge="47",state=120,moves=2,hold=0,path={{"Lin","R37P071",10,-1},{"Lin","R37P072",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="48",state=120,moves=1,hold=0,path={{"Lin","R37P073",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="49",state=130,moves=0,hold=300,path={},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"settle",150},{"write",DO_CHECK_VALVE_PRESS,1}},after={}},
  {edge="50",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,0},{"check",DI_PRESS_INSERTED,1}}},
  {edge="51",state=130,moves=0,hold=300,path={},before={{"write",DO_CHECK_VALVE_PRESS,0}},after={}},
  {edge="52",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}}},
  {edge="53",state=150,moves=1,hold=0,path={{"PTP","R37P074",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
  {edge="54",state=150,moves=1,hold=0,path={{"Lin","R37P075",10,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="55",state=140,moves=2,hold=0,path={{"Lin","R37P076",10,-1},{"Lin","R37P077",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"write",DO_CLAMP_CLOSE,0},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0}},after={}},
  {edge="56",state=150,moves=1,hold=0,path={{"Lin","R37P078",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="57",state=160,moves=2,hold=0,path={{"PTP","R37P079",40,120},{"PTP","R37P080",40,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0}},after={}},
  {edge="58",state=160,moves=1,hold=0,path={{"Lin","R37P081",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="59",state=160,moves=0,hold=350,path={},before={},after={{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0},{"check",DI_DRYING_POSITION_OCCUPIED,1}}},
  {edge="60",state=160,moves=1,hold=0,path={{"Lin","R37P082",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="61",state=170,moves=2,hold=0,path={{"PTP","R37P083",40,120},{"PTP","R37P084",40,-1}},before={},after={}},
  {edge="62",state=170,moves=1,hold=0,path={{"Lin","R37P085",10,-1}},before={},after={}},
  {edge="63",state=170,moves=1,hold=0,path={{"Lin","R37P086",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,1}},after={}},
  {edge="64",state=170,moves=0,hold=650,path={},before={},after={{"check",DI_DRYING_POSITION_OCCUPIED,0}}},
  {edge="65",state=170,moves=1,hold=0,path={{"Lin","R37P087",10,-1}},before={},after={}},
  {edge="94",state=180,moves=2,hold=0,path={{"PTP","R37P104",40,120},{"PTP","R37P001",40,-1}},before={{"check",DI_GRIPPER_OPEN,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
}
R36_ROUTES[1][2]={
  {edge="1",state=40,moves=2,hold=0,path={{"PTP","R37P002",40,120},{"PTP","R37P003",40,-1}},before={},after={}},
  {edge="2",state=50,moves=1,hold=0,path={{"Lin","R37P004",10,-1}},before={},after={}},
  {edge="3",state=50,moves=1,hold=0,path={{"Lin","R37P005",10,-1}},before={},after={}},
  {edge="4",state=50,moves=1,hold=0,path={{"Lin","R37P003",10,-1}},before={},after={{"check",DI_FILTER_DISPENSER_1_PRESENT,1}}},
  {edge="5",state=60,moves=3,hold=0,path={{"PTP","R37P006",40,120},{"PTP","R37P007",40,-1},{"Lin","R37P008",10,-1}},before={{"check",DI_FILTER_DISPENSER_1_PRESENT,1},{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="6",state=70,moves=4,hold=0,path={{"Lin","R37P009",10,-1},{"PTP","R37P010",40,60},{"PTP","R37P011",40,-1},{"Lin","R37P012",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="C1V2withdraw",state=80,moves=1,hold=0,path={{"Lin","R37P106",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_CLAMP_CLOSE,1},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}}},
  {edge="C1V2approach",state=90,moves=2,hold=0,path={{"PTP","R37P089",40,-1},{"Lin","R37P090",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"check",DI_CHECK_VALVE_2_STOCK_PRESENT,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_CHECK_VALVE_2_GATE_OPEN,0},{"check",DI_CHECK_VALVE_2_GATE_CLOSED,1},{"write",DO_CHECK_VALVE_2_FEED,1},{"check",DI_CHECK_VALVE_2_GATE_OPEN,1},{"check",DI_CHECK_VALVE_2_GATE_CLOSED,0}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="67",state=100,moves=4,hold=0,path={{"Lin","R37P091",10,-1},{"PTP","R37P092",40,120},{"PTP","R37P093",40,-1},{"Lin","R37P094",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_CHECK_VALVE_2_FEED,0},{"check",DI_CHECK_VALVE_2_GATE_OPEN,0},{"check",DI_CHECK_VALVE_2_GATE_CLOSED,1},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="68",state=100,moves=1,hold=0,path={{"Lin","R37P095",10,-1}},before={},after={}},
  {edge="69",state=100,moves=1,hold=0,path={{"Lin","R37P096",10,-1}},before={},after={}},
  {edge="70",state=100,moves=0,hold=300,path={},before={{"check",DI_GRIPPER_OPEN,1}},after={{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="71",state=100,moves=1,hold=0,path={{"Lin","R37P095",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={}},
  {edge="72",state=110,moves=2,hold=0,path={{"PTP","R37P097",40,-1},{"Lin","R37P067",10,-1}},before={},after={}},
  {edge="73",state=110,moves=1,hold=0,path={{"PTP","R37P066",20,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1},{"settle",150},{"write",DO_GLUE_TRIGGER,1}},after={{"settle",150},{"write",DO_GLUE_TRIGGER,0}}},
  {edge="74",state=120,moves=3,hold=0,path={{"Lin","R37P098",10,-1},{"PTP","R37P099",40,120},{"PTP","R37P100",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={}},
  {edge="75",state=120,moves=2,hold=0,path={{"Lin","R37P101",10,-1},{"Lin","R37P102",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="76",state=120,moves=1,hold=0,path={{"Lin","R37P103",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="77",state=130,moves=0,hold=300,path={},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"settle",150},{"write",DO_CHECK_VALVE_PRESS,1}},after={}},
  {edge="78",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,0},{"check",DI_PRESS_INSERTED,1}}},
  {edge="79",state=130,moves=0,hold=300,path={},before={{"write",DO_CHECK_VALVE_PRESS,0}},after={}},
  {edge="80",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}}},
  {edge="81",state=150,moves=1,hold=0,path={{"PTP","R37P074",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
  {edge="82",state=150,moves=1,hold=0,path={{"Lin","R37P075",10,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="83",state=140,moves=2,hold=0,path={{"Lin","R37P076",10,-1},{"Lin","R37P077",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"write",DO_CLAMP_CLOSE,0},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0}},after={}},
  {edge="84",state=150,moves=1,hold=0,path={{"Lin","R37P078",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="85",state=160,moves=2,hold=0,path={{"PTP","R37P079",40,120},{"PTP","R37P080",40,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0}},after={}},
  {edge="86",state=160,moves=1,hold=0,path={{"Lin","R37P081",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="87",state=160,moves=0,hold=350,path={},before={},after={{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0},{"check",DI_DRYING_POSITION_OCCUPIED,1}}},
  {edge="88",state=160,moves=1,hold=0,path={{"Lin","R37P082",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="89",state=170,moves=2,hold=0,path={{"PTP","R37P083",40,120},{"PTP","R37P084",40,-1}},before={},after={}},
  {edge="90",state=170,moves=1,hold=0,path={{"Lin","R37P085",10,-1}},before={},after={}},
  {edge="91",state=170,moves=1,hold=0,path={{"Lin","R37P086",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,1}},after={}},
  {edge="92",state=170,moves=0,hold=650,path={},before={},after={{"check",DI_DRYING_POSITION_OCCUPIED,0}}},
  {edge="93",state=170,moves=1,hold=0,path={{"Lin","R37P087",10,-1}},before={},after={}},
  {edge="94",state=180,moves=2,hold=0,path={{"PTP","R37P104",40,120},{"PTP","R37P001",40,-1}},before={{"check",DI_GRIPPER_OPEN,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
}
R36_ROUTES[2][1]={
  {edge="F2",state=40,moves=2,hold=0,path={{"PTP","R37P105",40,150},{"PTP","R37P015",40,-1}},before={},after={}},
  {edge="8",state=50,moves=1,hold=0,path={{"Lin","R37P016",10,-1}},before={},after={}},
  {edge="9",state=50,moves=1,hold=0,path={{"Lin","R37P017",10,-1}},before={},after={}},
  {edge="10",state=50,moves=1,hold=0,path={{"Lin","R37P015",10,-1}},before={},after={{"check",DI_FILTER_DISPENSER_2_PRESENT,1}}},
  {edge="11",state=60,moves=3,hold=0,path={{"PTP","R37P018",40,120},{"PTP","R37P019",40,-1},{"Lin","R37P020",10,-1}},before={{"check",DI_FILTER_DISPENSER_2_PRESENT,1},{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="12",state=70,moves=4,hold=0,path={{"Lin","R37P021",10,-1},{"PTP","R37P010",40,60},{"PTP","R37P011",40,-1},{"Lin","R37P012",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="C1V1withdraw",state=80,moves=1,hold=0,path={{"Lin","R37P106",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_CLAMP_CLOSE,1},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}}},
  {edge="C1V1approach",state=90,moves=3,hold=0,path={{"PTP","R37P107",40,120},{"PTP","R37P108",40,-1},{"Lin","R37P058",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"check",DI_CHECK_VALVE_PICK_PRESENT,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_CHECK_VALVE_GATE_OPEN,0},{"check",DI_CHECK_VALVE_GATE_CLOSED,1},{"write",DO_CHECK_VALVE_FEED,1},{"check",DI_CHECK_VALVE_GATE_OPEN,1},{"check",DI_CHECK_VALVE_GATE_CLOSED,0},{"check",DI_CHECK_VALVE_PICK_PRESENT,1}},after={{"settle",150},{"check",DI_CHECK_VALVE_PICK_PRESENT,1},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="39",state=100,moves=4,hold=0,path={{"Lin","R37P059",10,-1},{"PTP","R37P060",40,120},{"PTP","R37P061",40,-1},{"Lin","R37P062",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_CHECK_VALVE_FEED,0},{"check",DI_CHECK_VALVE_GATE_OPEN,0},{"check",DI_CHECK_VALVE_GATE_CLOSED,1},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="40",state=100,moves=1,hold=0,path={{"Lin","R37P063",10,-1}},before={},after={}},
  {edge="41",state=100,moves=1,hold=0,path={{"Lin","R37P064",10,-1}},before={},after={}},
  {edge="42",state=100,moves=0,hold=300,path={},before={{"check",DI_GRIPPER_OPEN,1}},after={{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="43",state=100,moves=1,hold=0,path={{"Lin","R37P063",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={}},
  {edge="44",state=110,moves=2,hold=0,path={{"PTP","R37P065",40,-1},{"Lin","R37P066",10,-1}},before={},after={}},
  {edge="45",state=110,moves=1,hold=0,path={{"PTP","R37P067",20,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1},{"settle",150},{"write",DO_GLUE_TRIGGER,1}},after={{"settle",150},{"write",DO_GLUE_TRIGGER,0}}},
  {edge="46",state=120,moves=3,hold=0,path={{"Lin","R37P068",10,-1},{"PTP","R37P069",40,120},{"PTP","R37P070",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={}},
  {edge="47",state=120,moves=2,hold=0,path={{"Lin","R37P071",10,-1},{"Lin","R37P072",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="48",state=120,moves=1,hold=0,path={{"Lin","R37P073",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="49",state=130,moves=0,hold=300,path={},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"settle",150},{"write",DO_CHECK_VALVE_PRESS,1}},after={}},
  {edge="50",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,0},{"check",DI_PRESS_INSERTED,1}}},
  {edge="51",state=130,moves=0,hold=300,path={},before={{"write",DO_CHECK_VALVE_PRESS,0}},after={}},
  {edge="52",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}}},
  {edge="53",state=150,moves=1,hold=0,path={{"PTP","R37P074",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
  {edge="54",state=150,moves=1,hold=0,path={{"Lin","R37P075",10,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="55",state=140,moves=2,hold=0,path={{"Lin","R37P076",10,-1},{"Lin","R37P077",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"write",DO_CLAMP_CLOSE,0},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0}},after={}},
  {edge="56",state=150,moves=1,hold=0,path={{"Lin","R37P078",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="57",state=160,moves=2,hold=0,path={{"PTP","R37P079",40,120},{"PTP","R37P080",40,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0}},after={}},
  {edge="58",state=160,moves=1,hold=0,path={{"Lin","R37P081",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="59",state=160,moves=0,hold=350,path={},before={},after={{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0},{"check",DI_DRYING_POSITION_OCCUPIED,1}}},
  {edge="60",state=160,moves=1,hold=0,path={{"Lin","R37P082",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="61",state=170,moves=2,hold=0,path={{"PTP","R37P083",40,120},{"PTP","R37P084",40,-1}},before={},after={}},
  {edge="62",state=170,moves=1,hold=0,path={{"Lin","R37P085",10,-1}},before={},after={}},
  {edge="63",state=170,moves=1,hold=0,path={{"Lin","R37P086",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,1}},after={}},
  {edge="64",state=170,moves=0,hold=650,path={},before={},after={{"check",DI_DRYING_POSITION_OCCUPIED,0}}},
  {edge="65",state=170,moves=1,hold=0,path={{"Lin","R37P087",10,-1}},before={},after={}},
  {edge="94",state=180,moves=2,hold=0,path={{"PTP","R37P104",40,120},{"PTP","R37P001",40,-1}},before={{"check",DI_GRIPPER_OPEN,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
}
R36_ROUTES[2][2]={
  {edge="F2",state=40,moves=2,hold=0,path={{"PTP","R37P105",40,150},{"PTP","R37P015",40,-1}},before={},after={}},
  {edge="8",state=50,moves=1,hold=0,path={{"Lin","R37P016",10,-1}},before={},after={}},
  {edge="9",state=50,moves=1,hold=0,path={{"Lin","R37P017",10,-1}},before={},after={}},
  {edge="10",state=50,moves=1,hold=0,path={{"Lin","R37P015",10,-1}},before={},after={{"check",DI_FILTER_DISPENSER_2_PRESENT,1}}},
  {edge="11",state=60,moves=3,hold=0,path={{"PTP","R37P018",40,120},{"PTP","R37P019",40,-1},{"Lin","R37P020",10,-1}},before={{"check",DI_FILTER_DISPENSER_2_PRESENT,1},{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="12",state=70,moves=4,hold=0,path={{"Lin","R37P021",10,-1},{"PTP","R37P010",40,60},{"PTP","R37P011",40,-1},{"Lin","R37P012",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="C1V2withdraw",state=80,moves=1,hold=0,path={{"Lin","R37P106",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_CLAMP_CLOSE,1},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}}},
  {edge="C1V2approach",state=90,moves=2,hold=0,path={{"PTP","R37P089",40,-1},{"Lin","R37P090",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"check",DI_CHECK_VALVE_2_STOCK_PRESENT,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_CHECK_VALVE_2_GATE_OPEN,0},{"check",DI_CHECK_VALVE_2_GATE_CLOSED,1},{"write",DO_CHECK_VALVE_2_FEED,1},{"check",DI_CHECK_VALVE_2_GATE_OPEN,1},{"check",DI_CHECK_VALVE_2_GATE_CLOSED,0}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="67",state=100,moves=4,hold=0,path={{"Lin","R37P091",10,-1},{"PTP","R37P092",40,120},{"PTP","R37P093",40,-1},{"Lin","R37P094",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_CHECK_VALVE_2_FEED,0},{"check",DI_CHECK_VALVE_2_GATE_OPEN,0},{"check",DI_CHECK_VALVE_2_GATE_CLOSED,1},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="68",state=100,moves=1,hold=0,path={{"Lin","R37P095",10,-1}},before={},after={}},
  {edge="69",state=100,moves=1,hold=0,path={{"Lin","R37P096",10,-1}},before={},after={}},
  {edge="70",state=100,moves=0,hold=300,path={},before={{"check",DI_GRIPPER_OPEN,1}},after={{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="71",state=100,moves=1,hold=0,path={{"Lin","R37P095",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={}},
  {edge="72",state=110,moves=2,hold=0,path={{"PTP","R37P097",40,-1},{"Lin","R37P067",10,-1}},before={},after={}},
  {edge="73",state=110,moves=1,hold=0,path={{"PTP","R37P066",20,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1},{"settle",150},{"write",DO_GLUE_TRIGGER,1}},after={{"settle",150},{"write",DO_GLUE_TRIGGER,0}}},
  {edge="74",state=120,moves=3,hold=0,path={{"Lin","R37P098",10,-1},{"PTP","R37P099",40,120},{"PTP","R37P100",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={}},
  {edge="75",state=120,moves=2,hold=0,path={{"Lin","R37P101",10,-1},{"Lin","R37P102",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="76",state=120,moves=1,hold=0,path={{"Lin","R37P103",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="77",state=130,moves=0,hold=300,path={},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"settle",150},{"write",DO_CHECK_VALVE_PRESS,1}},after={}},
  {edge="78",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,0},{"check",DI_PRESS_INSERTED,1}}},
  {edge="79",state=130,moves=0,hold=300,path={},before={{"write",DO_CHECK_VALVE_PRESS,0}},after={}},
  {edge="80",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}}},
  {edge="81",state=150,moves=1,hold=0,path={{"PTP","R37P074",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
  {edge="82",state=150,moves=1,hold=0,path={{"Lin","R37P075",10,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="83",state=140,moves=2,hold=0,path={{"Lin","R37P076",10,-1},{"Lin","R37P077",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"write",DO_CLAMP_CLOSE,0},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0}},after={}},
  {edge="84",state=150,moves=1,hold=0,path={{"Lin","R37P078",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="85",state=160,moves=2,hold=0,path={{"PTP","R37P079",40,120},{"PTP","R37P080",40,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0}},after={}},
  {edge="86",state=160,moves=1,hold=0,path={{"Lin","R37P081",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="87",state=160,moves=0,hold=350,path={},before={},after={{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0},{"check",DI_DRYING_POSITION_OCCUPIED,1}}},
  {edge="88",state=160,moves=1,hold=0,path={{"Lin","R37P082",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="89",state=170,moves=2,hold=0,path={{"PTP","R37P083",40,120},{"PTP","R37P084",40,-1}},before={},after={}},
  {edge="90",state=170,moves=1,hold=0,path={{"Lin","R37P085",10,-1}},before={},after={}},
  {edge="91",state=170,moves=1,hold=0,path={{"Lin","R37P086",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,1}},after={}},
  {edge="92",state=170,moves=0,hold=650,path={},before={},after={{"check",DI_DRYING_POSITION_OCCUPIED,0}}},
  {edge="93",state=170,moves=1,hold=0,path={{"Lin","R37P087",10,-1}},before={},after={}},
  {edge="94",state=180,moves=2,hold=0,path={{"PTP","R37P104",40,120},{"PTP","R37P001",40,-1}},before={{"check",DI_GRIPPER_OPEN,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
}
R36_ROUTES[3][1]={
  {edge="F3",state=40,moves=1,hold=0,path={{"PTP","R37P022",40,-1}},before={},after={}},
  {edge="14",state=50,moves=1,hold=0,path={{"Lin","R37P023",10,-1}},before={},after={}},
  {edge="15",state=50,moves=1,hold=0,path={{"Lin","R37P024",10,-1}},before={},after={}},
  {edge="16",state=50,moves=1,hold=0,path={{"Lin","R37P022",10,-1}},before={},after={{"check",DI_FILTER_DISPENSER_3_PRESENT,1}}},
  {edge="17",state=60,moves=3,hold=0,path={{"PTP","R37P025",40,120},{"PTP","R37P026",40,-1},{"Lin","R37P027",10,-1}},before={{"check",DI_FILTER_DISPENSER_3_PRESENT,1},{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="18",state=70,moves=4,hold=0,path={{"Lin","R37P028",10,-1},{"PTP","R37P029",40,120},{"PTP","R37P011",40,-1},{"Lin","R37P012",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="C1V1withdraw",state=80,moves=1,hold=0,path={{"Lin","R37P106",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_CLAMP_CLOSE,1},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}}},
  {edge="C1V1approach",state=90,moves=3,hold=0,path={{"PTP","R37P107",40,120},{"PTP","R37P108",40,-1},{"Lin","R37P058",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"check",DI_CHECK_VALVE_PICK_PRESENT,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_CHECK_VALVE_GATE_OPEN,0},{"check",DI_CHECK_VALVE_GATE_CLOSED,1},{"write",DO_CHECK_VALVE_FEED,1},{"check",DI_CHECK_VALVE_GATE_OPEN,1},{"check",DI_CHECK_VALVE_GATE_CLOSED,0},{"check",DI_CHECK_VALVE_PICK_PRESENT,1}},after={{"settle",150},{"check",DI_CHECK_VALVE_PICK_PRESENT,1},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="39",state=100,moves=4,hold=0,path={{"Lin","R37P059",10,-1},{"PTP","R37P060",40,120},{"PTP","R37P061",40,-1},{"Lin","R37P062",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_CHECK_VALVE_FEED,0},{"check",DI_CHECK_VALVE_GATE_OPEN,0},{"check",DI_CHECK_VALVE_GATE_CLOSED,1},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="40",state=100,moves=1,hold=0,path={{"Lin","R37P063",10,-1}},before={},after={}},
  {edge="41",state=100,moves=1,hold=0,path={{"Lin","R37P064",10,-1}},before={},after={}},
  {edge="42",state=100,moves=0,hold=300,path={},before={{"check",DI_GRIPPER_OPEN,1}},after={{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="43",state=100,moves=1,hold=0,path={{"Lin","R37P063",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={}},
  {edge="44",state=110,moves=2,hold=0,path={{"PTP","R37P065",40,-1},{"Lin","R37P066",10,-1}},before={},after={}},
  {edge="45",state=110,moves=1,hold=0,path={{"PTP","R37P067",20,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1},{"settle",150},{"write",DO_GLUE_TRIGGER,1}},after={{"settle",150},{"write",DO_GLUE_TRIGGER,0}}},
  {edge="46",state=120,moves=3,hold=0,path={{"Lin","R37P068",10,-1},{"PTP","R37P069",40,120},{"PTP","R37P070",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={}},
  {edge="47",state=120,moves=2,hold=0,path={{"Lin","R37P071",10,-1},{"Lin","R37P072",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="48",state=120,moves=1,hold=0,path={{"Lin","R37P073",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="49",state=130,moves=0,hold=300,path={},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"settle",150},{"write",DO_CHECK_VALVE_PRESS,1}},after={}},
  {edge="50",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,0},{"check",DI_PRESS_INSERTED,1}}},
  {edge="51",state=130,moves=0,hold=300,path={},before={{"write",DO_CHECK_VALVE_PRESS,0}},after={}},
  {edge="52",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}}},
  {edge="53",state=150,moves=1,hold=0,path={{"PTP","R37P074",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
  {edge="54",state=150,moves=1,hold=0,path={{"Lin","R37P075",10,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="55",state=140,moves=2,hold=0,path={{"Lin","R37P076",10,-1},{"Lin","R37P077",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"write",DO_CLAMP_CLOSE,0},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0}},after={}},
  {edge="56",state=150,moves=1,hold=0,path={{"Lin","R37P078",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="57",state=160,moves=2,hold=0,path={{"PTP","R37P079",40,120},{"PTP","R37P080",40,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0}},after={}},
  {edge="58",state=160,moves=1,hold=0,path={{"Lin","R37P081",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="59",state=160,moves=0,hold=350,path={},before={},after={{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0},{"check",DI_DRYING_POSITION_OCCUPIED,1}}},
  {edge="60",state=160,moves=1,hold=0,path={{"Lin","R37P082",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="61",state=170,moves=2,hold=0,path={{"PTP","R37P083",40,120},{"PTP","R37P084",40,-1}},before={},after={}},
  {edge="62",state=170,moves=1,hold=0,path={{"Lin","R37P085",10,-1}},before={},after={}},
  {edge="63",state=170,moves=1,hold=0,path={{"Lin","R37P086",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,1}},after={}},
  {edge="64",state=170,moves=0,hold=650,path={},before={},after={{"check",DI_DRYING_POSITION_OCCUPIED,0}}},
  {edge="65",state=170,moves=1,hold=0,path={{"Lin","R37P087",10,-1}},before={},after={}},
  {edge="94",state=180,moves=2,hold=0,path={{"PTP","R37P104",40,120},{"PTP","R37P001",40,-1}},before={{"check",DI_GRIPPER_OPEN,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
}
R36_ROUTES[3][2]={
  {edge="F3",state=40,moves=1,hold=0,path={{"PTP","R37P022",40,-1}},before={},after={}},
  {edge="14",state=50,moves=1,hold=0,path={{"Lin","R37P023",10,-1}},before={},after={}},
  {edge="15",state=50,moves=1,hold=0,path={{"Lin","R37P024",10,-1}},before={},after={}},
  {edge="16",state=50,moves=1,hold=0,path={{"Lin","R37P022",10,-1}},before={},after={{"check",DI_FILTER_DISPENSER_3_PRESENT,1}}},
  {edge="17",state=60,moves=3,hold=0,path={{"PTP","R37P025",40,120},{"PTP","R37P026",40,-1},{"Lin","R37P027",10,-1}},before={{"check",DI_FILTER_DISPENSER_3_PRESENT,1},{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="18",state=70,moves=4,hold=0,path={{"Lin","R37P028",10,-1},{"PTP","R37P029",40,120},{"PTP","R37P011",40,-1},{"Lin","R37P012",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="C1V2withdraw",state=80,moves=1,hold=0,path={{"Lin","R37P106",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_CLAMP_CLOSE,1},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}}},
  {edge="C1V2approach",state=90,moves=2,hold=0,path={{"PTP","R37P089",40,-1},{"Lin","R37P090",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"check",DI_CHECK_VALVE_2_STOCK_PRESENT,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_CHECK_VALVE_2_GATE_OPEN,0},{"check",DI_CHECK_VALVE_2_GATE_CLOSED,1},{"write",DO_CHECK_VALVE_2_FEED,1},{"check",DI_CHECK_VALVE_2_GATE_OPEN,1},{"check",DI_CHECK_VALVE_2_GATE_CLOSED,0}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="67",state=100,moves=4,hold=0,path={{"Lin","R37P091",10,-1},{"PTP","R37P092",40,120},{"PTP","R37P093",40,-1},{"Lin","R37P094",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_CHECK_VALVE_2_FEED,0},{"check",DI_CHECK_VALVE_2_GATE_OPEN,0},{"check",DI_CHECK_VALVE_2_GATE_CLOSED,1},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="68",state=100,moves=1,hold=0,path={{"Lin","R37P095",10,-1}},before={},after={}},
  {edge="69",state=100,moves=1,hold=0,path={{"Lin","R37P096",10,-1}},before={},after={}},
  {edge="70",state=100,moves=0,hold=300,path={},before={{"check",DI_GRIPPER_OPEN,1}},after={{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="71",state=100,moves=1,hold=0,path={{"Lin","R37P095",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={}},
  {edge="72",state=110,moves=2,hold=0,path={{"PTP","R37P097",40,-1},{"Lin","R37P067",10,-1}},before={},after={}},
  {edge="73",state=110,moves=1,hold=0,path={{"PTP","R37P066",20,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1},{"settle",150},{"write",DO_GLUE_TRIGGER,1}},after={{"settle",150},{"write",DO_GLUE_TRIGGER,0}}},
  {edge="74",state=120,moves=3,hold=0,path={{"Lin","R37P098",10,-1},{"PTP","R37P099",40,120},{"PTP","R37P100",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={}},
  {edge="75",state=120,moves=2,hold=0,path={{"Lin","R37P101",10,-1},{"Lin","R37P102",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="76",state=120,moves=1,hold=0,path={{"Lin","R37P103",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="77",state=130,moves=0,hold=300,path={},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"settle",150},{"write",DO_CHECK_VALVE_PRESS,1}},after={}},
  {edge="78",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,0},{"check",DI_PRESS_INSERTED,1}}},
  {edge="79",state=130,moves=0,hold=300,path={},before={{"write",DO_CHECK_VALVE_PRESS,0}},after={}},
  {edge="80",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}}},
  {edge="81",state=150,moves=1,hold=0,path={{"PTP","R37P074",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
  {edge="82",state=150,moves=1,hold=0,path={{"Lin","R37P075",10,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="83",state=140,moves=2,hold=0,path={{"Lin","R37P076",10,-1},{"Lin","R37P077",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"write",DO_CLAMP_CLOSE,0},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0}},after={}},
  {edge="84",state=150,moves=1,hold=0,path={{"Lin","R37P078",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="85",state=160,moves=2,hold=0,path={{"PTP","R37P079",40,120},{"PTP","R37P080",40,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0}},after={}},
  {edge="86",state=160,moves=1,hold=0,path={{"Lin","R37P081",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="87",state=160,moves=0,hold=350,path={},before={},after={{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0},{"check",DI_DRYING_POSITION_OCCUPIED,1}}},
  {edge="88",state=160,moves=1,hold=0,path={{"Lin","R37P082",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="89",state=170,moves=2,hold=0,path={{"PTP","R37P083",40,120},{"PTP","R37P084",40,-1}},before={},after={}},
  {edge="90",state=170,moves=1,hold=0,path={{"Lin","R37P085",10,-1}},before={},after={}},
  {edge="91",state=170,moves=1,hold=0,path={{"Lin","R37P086",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,1}},after={}},
  {edge="92",state=170,moves=0,hold=650,path={},before={},after={{"check",DI_DRYING_POSITION_OCCUPIED,0}}},
  {edge="93",state=170,moves=1,hold=0,path={{"Lin","R37P087",10,-1}},before={},after={}},
  {edge="94",state=180,moves=2,hold=0,path={{"PTP","R37P104",40,120},{"PTP","R37P001",40,-1}},before={{"check",DI_GRIPPER_OPEN,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
}
R36_ROUTES[4][1]={
  {edge="F4",state=40,moves=1,hold=0,path={{"PTP","R37P030",40,-1}},before={},after={}},
  {edge="20",state=50,moves=1,hold=0,path={{"Lin","R37P031",10,-1}},before={},after={}},
  {edge="21",state=50,moves=1,hold=0,path={{"Lin","R37P032",10,-1}},before={},after={}},
  {edge="22",state=50,moves=1,hold=0,path={{"Lin","R37P030",10,-1}},before={},after={{"check",DI_FILTER_DISPENSER_4_PRESENT,1}}},
  {edge="23",state=60,moves=3,hold=0,path={{"PTP","R37P033",40,120},{"PTP","R37P034",40,-1},{"Lin","R37P035",10,-1}},before={{"check",DI_FILTER_DISPENSER_4_PRESENT,1},{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="24",state=70,moves=4,hold=0,path={{"Lin","R37P036",10,-1},{"PTP","R37P037",40,60},{"PTP","R37P038",40,-1},{"Lin","R37P039",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="C2V1withdraw",state=80,moves=1,hold=0,path={{"Lin","R37P040",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_CLAMP_CLOSE,1},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}}},
  {edge="C2V1approach",state=90,moves=3,hold=0,path={{"PTP","R37P109",40,120},{"PTP","R37P108",40,-1},{"Lin","R37P058",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"check",DI_CHECK_VALVE_PICK_PRESENT,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_CHECK_VALVE_GATE_OPEN,0},{"check",DI_CHECK_VALVE_GATE_CLOSED,1},{"write",DO_CHECK_VALVE_FEED,1},{"check",DI_CHECK_VALVE_GATE_OPEN,1},{"check",DI_CHECK_VALVE_GATE_CLOSED,0},{"check",DI_CHECK_VALVE_PICK_PRESENT,1}},after={{"settle",150},{"check",DI_CHECK_VALVE_PICK_PRESENT,1},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="39",state=100,moves=4,hold=0,path={{"Lin","R37P059",10,-1},{"PTP","R37P060",40,120},{"PTP","R37P061",40,-1},{"Lin","R37P062",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_CHECK_VALVE_FEED,0},{"check",DI_CHECK_VALVE_GATE_OPEN,0},{"check",DI_CHECK_VALVE_GATE_CLOSED,1},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="40",state=100,moves=1,hold=0,path={{"Lin","R37P063",10,-1}},before={},after={}},
  {edge="41",state=100,moves=1,hold=0,path={{"Lin","R37P064",10,-1}},before={},after={}},
  {edge="42",state=100,moves=0,hold=300,path={},before={{"check",DI_GRIPPER_OPEN,1}},after={{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="43",state=100,moves=1,hold=0,path={{"Lin","R37P063",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={}},
  {edge="44",state=110,moves=2,hold=0,path={{"PTP","R37P065",40,-1},{"Lin","R37P066",10,-1}},before={},after={}},
  {edge="45",state=110,moves=1,hold=0,path={{"PTP","R37P067",20,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1},{"settle",150},{"write",DO_GLUE_TRIGGER,1}},after={{"settle",150},{"write",DO_GLUE_TRIGGER,0}}},
  {edge="46",state=120,moves=3,hold=0,path={{"Lin","R37P068",10,-1},{"PTP","R37P069",40,120},{"PTP","R37P070",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={}},
  {edge="47",state=120,moves=2,hold=0,path={{"Lin","R37P071",10,-1},{"Lin","R37P072",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="48",state=120,moves=1,hold=0,path={{"Lin","R37P073",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="49",state=130,moves=0,hold=300,path={},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"settle",150},{"write",DO_CHECK_VALVE_PRESS,1}},after={}},
  {edge="50",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,0},{"check",DI_PRESS_INSERTED,1}}},
  {edge="51",state=130,moves=0,hold=300,path={},before={{"write",DO_CHECK_VALVE_PRESS,0}},after={}},
  {edge="52",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}}},
  {edge="53",state=150,moves=1,hold=0,path={{"PTP","R37P074",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
  {edge="54",state=150,moves=1,hold=0,path={{"Lin","R37P075",10,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="55",state=140,moves=2,hold=0,path={{"Lin","R37P076",10,-1},{"Lin","R37P077",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"write",DO_CLAMP_CLOSE,0},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0}},after={}},
  {edge="56",state=150,moves=1,hold=0,path={{"Lin","R37P078",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="57",state=160,moves=2,hold=0,path={{"PTP","R37P079",40,120},{"PTP","R37P080",40,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0}},after={}},
  {edge="58",state=160,moves=1,hold=0,path={{"Lin","R37P081",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="59",state=160,moves=0,hold=350,path={},before={},after={{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0},{"check",DI_DRYING_POSITION_OCCUPIED,1}}},
  {edge="60",state=160,moves=1,hold=0,path={{"Lin","R37P082",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="61",state=170,moves=2,hold=0,path={{"PTP","R37P083",40,120},{"PTP","R37P084",40,-1}},before={},after={}},
  {edge="62",state=170,moves=1,hold=0,path={{"Lin","R37P085",10,-1}},before={},after={}},
  {edge="63",state=170,moves=1,hold=0,path={{"Lin","R37P086",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,1}},after={}},
  {edge="64",state=170,moves=0,hold=650,path={},before={},after={{"check",DI_DRYING_POSITION_OCCUPIED,0}}},
  {edge="65",state=170,moves=1,hold=0,path={{"Lin","R37P087",10,-1}},before={},after={}},
  {edge="94",state=180,moves=2,hold=0,path={{"PTP","R37P104",40,120},{"PTP","R37P001",40,-1}},before={{"check",DI_GRIPPER_OPEN,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
}
R36_ROUTES[4][2]={
  {edge="F4",state=40,moves=1,hold=0,path={{"PTP","R37P030",40,-1}},before={},after={}},
  {edge="20",state=50,moves=1,hold=0,path={{"Lin","R37P031",10,-1}},before={},after={}},
  {edge="21",state=50,moves=1,hold=0,path={{"Lin","R37P032",10,-1}},before={},after={}},
  {edge="22",state=50,moves=1,hold=0,path={{"Lin","R37P030",10,-1}},before={},after={{"check",DI_FILTER_DISPENSER_4_PRESENT,1}}},
  {edge="23",state=60,moves=3,hold=0,path={{"PTP","R37P033",40,120},{"PTP","R37P034",40,-1},{"Lin","R37P035",10,-1}},before={{"check",DI_FILTER_DISPENSER_4_PRESENT,1},{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="24",state=70,moves=4,hold=0,path={{"Lin","R37P036",10,-1},{"PTP","R37P037",40,60},{"PTP","R37P038",40,-1},{"Lin","R37P039",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="C2V2withdraw",state=80,moves=1,hold=0,path={{"Lin","R37P040",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_CLAMP_CLOSE,1},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}}},
  {edge="C2V2approach",state=90,moves=3,hold=0,path={{"PTP","R37P110",40,150},{"PTP","R37P089",40,-1},{"Lin","R37P090",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"check",DI_CHECK_VALVE_2_STOCK_PRESENT,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_CHECK_VALVE_2_GATE_OPEN,0},{"check",DI_CHECK_VALVE_2_GATE_CLOSED,1},{"write",DO_CHECK_VALVE_2_FEED,1},{"check",DI_CHECK_VALVE_2_GATE_OPEN,1},{"check",DI_CHECK_VALVE_2_GATE_CLOSED,0}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="67",state=100,moves=4,hold=0,path={{"Lin","R37P091",10,-1},{"PTP","R37P092",40,120},{"PTP","R37P093",40,-1},{"Lin","R37P094",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_CHECK_VALVE_2_FEED,0},{"check",DI_CHECK_VALVE_2_GATE_OPEN,0},{"check",DI_CHECK_VALVE_2_GATE_CLOSED,1},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="68",state=100,moves=1,hold=0,path={{"Lin","R37P095",10,-1}},before={},after={}},
  {edge="69",state=100,moves=1,hold=0,path={{"Lin","R37P096",10,-1}},before={},after={}},
  {edge="70",state=100,moves=0,hold=300,path={},before={{"check",DI_GRIPPER_OPEN,1}},after={{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="71",state=100,moves=1,hold=0,path={{"Lin","R37P095",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={}},
  {edge="72",state=110,moves=2,hold=0,path={{"PTP","R37P097",40,-1},{"Lin","R37P067",10,-1}},before={},after={}},
  {edge="73",state=110,moves=1,hold=0,path={{"PTP","R37P066",20,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1},{"settle",150},{"write",DO_GLUE_TRIGGER,1}},after={{"settle",150},{"write",DO_GLUE_TRIGGER,0}}},
  {edge="74",state=120,moves=3,hold=0,path={{"Lin","R37P098",10,-1},{"PTP","R37P099",40,120},{"PTP","R37P100",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={}},
  {edge="75",state=120,moves=2,hold=0,path={{"Lin","R37P101",10,-1},{"Lin","R37P102",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="76",state=120,moves=1,hold=0,path={{"Lin","R37P103",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="77",state=130,moves=0,hold=300,path={},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"settle",150},{"write",DO_CHECK_VALVE_PRESS,1}},after={}},
  {edge="78",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,0},{"check",DI_PRESS_INSERTED,1}}},
  {edge="79",state=130,moves=0,hold=300,path={},before={{"write",DO_CHECK_VALVE_PRESS,0}},after={}},
  {edge="80",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}}},
  {edge="81",state=150,moves=1,hold=0,path={{"PTP","R37P074",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
  {edge="82",state=150,moves=1,hold=0,path={{"Lin","R37P075",10,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="83",state=140,moves=2,hold=0,path={{"Lin","R37P076",10,-1},{"Lin","R37P077",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"write",DO_CLAMP_CLOSE,0},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0}},after={}},
  {edge="84",state=150,moves=1,hold=0,path={{"Lin","R37P078",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="85",state=160,moves=2,hold=0,path={{"PTP","R37P079",40,120},{"PTP","R37P080",40,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0}},after={}},
  {edge="86",state=160,moves=1,hold=0,path={{"Lin","R37P081",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="87",state=160,moves=0,hold=350,path={},before={},after={{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0},{"check",DI_DRYING_POSITION_OCCUPIED,1}}},
  {edge="88",state=160,moves=1,hold=0,path={{"Lin","R37P082",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="89",state=170,moves=2,hold=0,path={{"PTP","R37P083",40,120},{"PTP","R37P084",40,-1}},before={},after={}},
  {edge="90",state=170,moves=1,hold=0,path={{"Lin","R37P085",10,-1}},before={},after={}},
  {edge="91",state=170,moves=1,hold=0,path={{"Lin","R37P086",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,1}},after={}},
  {edge="92",state=170,moves=0,hold=650,path={},before={},after={{"check",DI_DRYING_POSITION_OCCUPIED,0}}},
  {edge="93",state=170,moves=1,hold=0,path={{"Lin","R37P087",10,-1}},before={},after={}},
  {edge="94",state=180,moves=2,hold=0,path={{"PTP","R37P104",40,120},{"PTP","R37P001",40,-1}},before={{"check",DI_GRIPPER_OPEN,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
}
R36_ROUTES[5][1]={
  {edge="F5",state=40,moves=1,hold=0,path={{"PTP","R37P041",40,-1}},before={},after={}},
  {edge="26",state=50,moves=1,hold=0,path={{"Lin","R37P042",10,-1}},before={},after={}},
  {edge="27",state=50,moves=1,hold=0,path={{"Lin","R37P043",10,-1}},before={},after={}},
  {edge="28",state=50,moves=1,hold=0,path={{"Lin","R37P041",10,-1}},before={},after={{"check",DI_FILTER_DISPENSER_5_PRESENT,1}}},
  {edge="29",state=60,moves=2,hold=0,path={{"PTP","R37P044",40,-1},{"Lin","R37P045",10,-1}},before={{"check",DI_FILTER_DISPENSER_5_PRESENT,1},{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="30",state=70,moves=4,hold=0,path={{"Lin","R37P046",10,-1},{"PTP","R37P037",40,60},{"PTP","R37P038",40,-1},{"Lin","R37P039",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="C2V1withdraw",state=80,moves=1,hold=0,path={{"Lin","R37P040",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_CLAMP_CLOSE,1},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}}},
  {edge="C2V1approach",state=90,moves=3,hold=0,path={{"PTP","R37P109",40,120},{"PTP","R37P108",40,-1},{"Lin","R37P058",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"check",DI_CHECK_VALVE_PICK_PRESENT,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_CHECK_VALVE_GATE_OPEN,0},{"check",DI_CHECK_VALVE_GATE_CLOSED,1},{"write",DO_CHECK_VALVE_FEED,1},{"check",DI_CHECK_VALVE_GATE_OPEN,1},{"check",DI_CHECK_VALVE_GATE_CLOSED,0},{"check",DI_CHECK_VALVE_PICK_PRESENT,1}},after={{"settle",150},{"check",DI_CHECK_VALVE_PICK_PRESENT,1},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="39",state=100,moves=4,hold=0,path={{"Lin","R37P059",10,-1},{"PTP","R37P060",40,120},{"PTP","R37P061",40,-1},{"Lin","R37P062",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_CHECK_VALVE_FEED,0},{"check",DI_CHECK_VALVE_GATE_OPEN,0},{"check",DI_CHECK_VALVE_GATE_CLOSED,1},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="40",state=100,moves=1,hold=0,path={{"Lin","R37P063",10,-1}},before={},after={}},
  {edge="41",state=100,moves=1,hold=0,path={{"Lin","R37P064",10,-1}},before={},after={}},
  {edge="42",state=100,moves=0,hold=300,path={},before={{"check",DI_GRIPPER_OPEN,1}},after={{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="43",state=100,moves=1,hold=0,path={{"Lin","R37P063",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={}},
  {edge="44",state=110,moves=2,hold=0,path={{"PTP","R37P065",40,-1},{"Lin","R37P066",10,-1}},before={},after={}},
  {edge="45",state=110,moves=1,hold=0,path={{"PTP","R37P067",20,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1},{"settle",150},{"write",DO_GLUE_TRIGGER,1}},after={{"settle",150},{"write",DO_GLUE_TRIGGER,0}}},
  {edge="46",state=120,moves=3,hold=0,path={{"Lin","R37P068",10,-1},{"PTP","R37P069",40,120},{"PTP","R37P070",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={}},
  {edge="47",state=120,moves=2,hold=0,path={{"Lin","R37P071",10,-1},{"Lin","R37P072",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="48",state=120,moves=1,hold=0,path={{"Lin","R37P073",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="49",state=130,moves=0,hold=300,path={},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"settle",150},{"write",DO_CHECK_VALVE_PRESS,1}},after={}},
  {edge="50",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,0},{"check",DI_PRESS_INSERTED,1}}},
  {edge="51",state=130,moves=0,hold=300,path={},before={{"write",DO_CHECK_VALVE_PRESS,0}},after={}},
  {edge="52",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}}},
  {edge="53",state=150,moves=1,hold=0,path={{"PTP","R37P074",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
  {edge="54",state=150,moves=1,hold=0,path={{"Lin","R37P075",10,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="55",state=140,moves=2,hold=0,path={{"Lin","R37P076",10,-1},{"Lin","R37P077",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"write",DO_CLAMP_CLOSE,0},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0}},after={}},
  {edge="56",state=150,moves=1,hold=0,path={{"Lin","R37P078",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="57",state=160,moves=2,hold=0,path={{"PTP","R37P079",40,120},{"PTP","R37P080",40,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0}},after={}},
  {edge="58",state=160,moves=1,hold=0,path={{"Lin","R37P081",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="59",state=160,moves=0,hold=350,path={},before={},after={{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0},{"check",DI_DRYING_POSITION_OCCUPIED,1}}},
  {edge="60",state=160,moves=1,hold=0,path={{"Lin","R37P082",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="61",state=170,moves=2,hold=0,path={{"PTP","R37P083",40,120},{"PTP","R37P084",40,-1}},before={},after={}},
  {edge="62",state=170,moves=1,hold=0,path={{"Lin","R37P085",10,-1}},before={},after={}},
  {edge="63",state=170,moves=1,hold=0,path={{"Lin","R37P086",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,1}},after={}},
  {edge="64",state=170,moves=0,hold=650,path={},before={},after={{"check",DI_DRYING_POSITION_OCCUPIED,0}}},
  {edge="65",state=170,moves=1,hold=0,path={{"Lin","R37P087",10,-1}},before={},after={}},
  {edge="94",state=180,moves=2,hold=0,path={{"PTP","R37P104",40,120},{"PTP","R37P001",40,-1}},before={{"check",DI_GRIPPER_OPEN,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
}
R36_ROUTES[5][2]={
  {edge="F5",state=40,moves=1,hold=0,path={{"PTP","R37P041",40,-1}},before={},after={}},
  {edge="26",state=50,moves=1,hold=0,path={{"Lin","R37P042",10,-1}},before={},after={}},
  {edge="27",state=50,moves=1,hold=0,path={{"Lin","R37P043",10,-1}},before={},after={}},
  {edge="28",state=50,moves=1,hold=0,path={{"Lin","R37P041",10,-1}},before={},after={{"check",DI_FILTER_DISPENSER_5_PRESENT,1}}},
  {edge="29",state=60,moves=2,hold=0,path={{"PTP","R37P044",40,-1},{"Lin","R37P045",10,-1}},before={{"check",DI_FILTER_DISPENSER_5_PRESENT,1},{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="30",state=70,moves=4,hold=0,path={{"Lin","R37P046",10,-1},{"PTP","R37P037",40,60},{"PTP","R37P038",40,-1},{"Lin","R37P039",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="C2V2withdraw",state=80,moves=1,hold=0,path={{"Lin","R37P040",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_CLAMP_CLOSE,1},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}}},
  {edge="C2V2approach",state=90,moves=3,hold=0,path={{"PTP","R37P110",40,150},{"PTP","R37P089",40,-1},{"Lin","R37P090",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"check",DI_CHECK_VALVE_2_STOCK_PRESENT,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_CHECK_VALVE_2_GATE_OPEN,0},{"check",DI_CHECK_VALVE_2_GATE_CLOSED,1},{"write",DO_CHECK_VALVE_2_FEED,1},{"check",DI_CHECK_VALVE_2_GATE_OPEN,1},{"check",DI_CHECK_VALVE_2_GATE_CLOSED,0}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="67",state=100,moves=4,hold=0,path={{"Lin","R37P091",10,-1},{"PTP","R37P092",40,120},{"PTP","R37P093",40,-1},{"Lin","R37P094",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_CHECK_VALVE_2_FEED,0},{"check",DI_CHECK_VALVE_2_GATE_OPEN,0},{"check",DI_CHECK_VALVE_2_GATE_CLOSED,1},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="68",state=100,moves=1,hold=0,path={{"Lin","R37P095",10,-1}},before={},after={}},
  {edge="69",state=100,moves=1,hold=0,path={{"Lin","R37P096",10,-1}},before={},after={}},
  {edge="70",state=100,moves=0,hold=300,path={},before={{"check",DI_GRIPPER_OPEN,1}},after={{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="71",state=100,moves=1,hold=0,path={{"Lin","R37P095",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={}},
  {edge="72",state=110,moves=2,hold=0,path={{"PTP","R37P097",40,-1},{"Lin","R37P067",10,-1}},before={},after={}},
  {edge="73",state=110,moves=1,hold=0,path={{"PTP","R37P066",20,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1},{"settle",150},{"write",DO_GLUE_TRIGGER,1}},after={{"settle",150},{"write",DO_GLUE_TRIGGER,0}}},
  {edge="74",state=120,moves=3,hold=0,path={{"Lin","R37P098",10,-1},{"PTP","R37P099",40,120},{"PTP","R37P100",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={}},
  {edge="75",state=120,moves=2,hold=0,path={{"Lin","R37P101",10,-1},{"Lin","R37P102",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="76",state=120,moves=1,hold=0,path={{"Lin","R37P103",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="77",state=130,moves=0,hold=300,path={},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"settle",150},{"write",DO_CHECK_VALVE_PRESS,1}},after={}},
  {edge="78",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,0},{"check",DI_PRESS_INSERTED,1}}},
  {edge="79",state=130,moves=0,hold=300,path={},before={{"write",DO_CHECK_VALVE_PRESS,0}},after={}},
  {edge="80",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}}},
  {edge="81",state=150,moves=1,hold=0,path={{"PTP","R37P074",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
  {edge="82",state=150,moves=1,hold=0,path={{"Lin","R37P075",10,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="83",state=140,moves=2,hold=0,path={{"Lin","R37P076",10,-1},{"Lin","R37P077",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"write",DO_CLAMP_CLOSE,0},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0}},after={}},
  {edge="84",state=150,moves=1,hold=0,path={{"Lin","R37P078",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="85",state=160,moves=2,hold=0,path={{"PTP","R37P079",40,120},{"PTP","R37P080",40,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0}},after={}},
  {edge="86",state=160,moves=1,hold=0,path={{"Lin","R37P081",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="87",state=160,moves=0,hold=350,path={},before={},after={{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0},{"check",DI_DRYING_POSITION_OCCUPIED,1}}},
  {edge="88",state=160,moves=1,hold=0,path={{"Lin","R37P082",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="89",state=170,moves=2,hold=0,path={{"PTP","R37P083",40,120},{"PTP","R37P084",40,-1}},before={},after={}},
  {edge="90",state=170,moves=1,hold=0,path={{"Lin","R37P085",10,-1}},before={},after={}},
  {edge="91",state=170,moves=1,hold=0,path={{"Lin","R37P086",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,1}},after={}},
  {edge="92",state=170,moves=0,hold=650,path={},before={},after={{"check",DI_DRYING_POSITION_OCCUPIED,0}}},
  {edge="93",state=170,moves=1,hold=0,path={{"Lin","R37P087",10,-1}},before={},after={}},
  {edge="94",state=180,moves=2,hold=0,path={{"PTP","R37P104",40,120},{"PTP","R37P001",40,-1}},before={{"check",DI_GRIPPER_OPEN,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
}
R36_ROUTES[6][1]={
  {edge="F6",state=40,moves=1,hold=0,path={{"PTP","R37P047",40,-1}},before={},after={}},
  {edge="32",state=50,moves=1,hold=0,path={{"Lin","R37P048",10,-1}},before={},after={}},
  {edge="33",state=50,moves=1,hold=0,path={{"Lin","R37P049",10,-1}},before={},after={}},
  {edge="34",state=50,moves=1,hold=0,path={{"Lin","R37P047",10,-1}},before={},after={{"check",DI_FILTER_DISPENSER_6_PRESENT,1}}},
  {edge="35",state=60,moves=3,hold=0,path={{"PTP","R37P050",40,120},{"PTP","R37P051",40,-1},{"Lin","R37P052",10,-1}},before={{"check",DI_FILTER_DISPENSER_6_PRESENT,1},{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="36",state=60,moves=1,hold=0,path={{"Lin","R37P053",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="37",state=70,moves=3,hold=0,path={{"PTP","R37P054",40,120},{"PTP","R37P038",40,-1},{"Lin","R37P039",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="C2V1withdraw",state=80,moves=1,hold=0,path={{"Lin","R37P040",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_CLAMP_CLOSE,1},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}}},
  {edge="C2V1approach",state=90,moves=3,hold=0,path={{"PTP","R37P109",40,120},{"PTP","R37P108",40,-1},{"Lin","R37P058",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"check",DI_CHECK_VALVE_PICK_PRESENT,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_CHECK_VALVE_GATE_OPEN,0},{"check",DI_CHECK_VALVE_GATE_CLOSED,1},{"write",DO_CHECK_VALVE_FEED,1},{"check",DI_CHECK_VALVE_GATE_OPEN,1},{"check",DI_CHECK_VALVE_GATE_CLOSED,0},{"check",DI_CHECK_VALVE_PICK_PRESENT,1}},after={{"settle",150},{"check",DI_CHECK_VALVE_PICK_PRESENT,1},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="39",state=100,moves=4,hold=0,path={{"Lin","R37P059",10,-1},{"PTP","R37P060",40,120},{"PTP","R37P061",40,-1},{"Lin","R37P062",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_CHECK_VALVE_FEED,0},{"check",DI_CHECK_VALVE_GATE_OPEN,0},{"check",DI_CHECK_VALVE_GATE_CLOSED,1},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="40",state=100,moves=1,hold=0,path={{"Lin","R37P063",10,-1}},before={},after={}},
  {edge="41",state=100,moves=1,hold=0,path={{"Lin","R37P064",10,-1}},before={},after={}},
  {edge="42",state=100,moves=0,hold=300,path={},before={{"check",DI_GRIPPER_OPEN,1}},after={{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="43",state=100,moves=1,hold=0,path={{"Lin","R37P063",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={}},
  {edge="44",state=110,moves=2,hold=0,path={{"PTP","R37P065",40,-1},{"Lin","R37P066",10,-1}},before={},after={}},
  {edge="45",state=110,moves=1,hold=0,path={{"PTP","R37P067",20,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1},{"settle",150},{"write",DO_GLUE_TRIGGER,1}},after={{"settle",150},{"write",DO_GLUE_TRIGGER,0}}},
  {edge="46",state=120,moves=3,hold=0,path={{"Lin","R37P068",10,-1},{"PTP","R37P069",40,120},{"PTP","R37P070",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={}},
  {edge="47",state=120,moves=2,hold=0,path={{"Lin","R37P071",10,-1},{"Lin","R37P072",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="48",state=120,moves=1,hold=0,path={{"Lin","R37P073",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="49",state=130,moves=0,hold=300,path={},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"settle",150},{"write",DO_CHECK_VALVE_PRESS,1}},after={}},
  {edge="50",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,0},{"check",DI_PRESS_INSERTED,1}}},
  {edge="51",state=130,moves=0,hold=300,path={},before={{"write",DO_CHECK_VALVE_PRESS,0}},after={}},
  {edge="52",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}}},
  {edge="53",state=150,moves=1,hold=0,path={{"PTP","R37P074",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
  {edge="54",state=150,moves=1,hold=0,path={{"Lin","R37P075",10,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="55",state=140,moves=2,hold=0,path={{"Lin","R37P076",10,-1},{"Lin","R37P077",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"write",DO_CLAMP_CLOSE,0},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0}},after={}},
  {edge="56",state=150,moves=1,hold=0,path={{"Lin","R37P078",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="57",state=160,moves=2,hold=0,path={{"PTP","R37P079",40,120},{"PTP","R37P080",40,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0}},after={}},
  {edge="58",state=160,moves=1,hold=0,path={{"Lin","R37P081",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="59",state=160,moves=0,hold=350,path={},before={},after={{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0},{"check",DI_DRYING_POSITION_OCCUPIED,1}}},
  {edge="60",state=160,moves=1,hold=0,path={{"Lin","R37P082",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="61",state=170,moves=2,hold=0,path={{"PTP","R37P083",40,120},{"PTP","R37P084",40,-1}},before={},after={}},
  {edge="62",state=170,moves=1,hold=0,path={{"Lin","R37P085",10,-1}},before={},after={}},
  {edge="63",state=170,moves=1,hold=0,path={{"Lin","R37P086",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,1}},after={}},
  {edge="64",state=170,moves=0,hold=650,path={},before={},after={{"check",DI_DRYING_POSITION_OCCUPIED,0}}},
  {edge="65",state=170,moves=1,hold=0,path={{"Lin","R37P087",10,-1}},before={},after={}},
  {edge="94",state=180,moves=2,hold=0,path={{"PTP","R37P104",40,120},{"PTP","R37P001",40,-1}},before={{"check",DI_GRIPPER_OPEN,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
}
R36_ROUTES[6][2]={
  {edge="F6",state=40,moves=1,hold=0,path={{"PTP","R37P047",40,-1}},before={},after={}},
  {edge="32",state=50,moves=1,hold=0,path={{"Lin","R37P048",10,-1}},before={},after={}},
  {edge="33",state=50,moves=1,hold=0,path={{"Lin","R37P049",10,-1}},before={},after={}},
  {edge="34",state=50,moves=1,hold=0,path={{"Lin","R37P047",10,-1}},before={},after={{"check",DI_FILTER_DISPENSER_6_PRESENT,1}}},
  {edge="35",state=60,moves=3,hold=0,path={{"PTP","R37P050",40,120},{"PTP","R37P051",40,-1},{"Lin","R37P052",10,-1}},before={{"check",DI_FILTER_DISPENSER_6_PRESENT,1},{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="36",state=60,moves=1,hold=0,path={{"Lin","R37P053",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="37",state=70,moves=3,hold=0,path={{"PTP","R37P054",40,120},{"PTP","R37P038",40,-1},{"Lin","R37P039",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="C2V2withdraw",state=80,moves=1,hold=0,path={{"Lin","R37P040",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={{"settle",150},{"write",DO_CLAMP_CLOSE,1},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}}},
  {edge="C2V2approach",state=90,moves=3,hold=0,path={{"PTP","R37P110",40,150},{"PTP","R37P089",40,-1},{"Lin","R37P090",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"check",DI_CHECK_VALVE_2_STOCK_PRESENT,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_CHECK_VALVE_2_GATE_OPEN,0},{"check",DI_CHECK_VALVE_2_GATE_CLOSED,1},{"write",DO_CHECK_VALVE_2_FEED,1},{"check",DI_CHECK_VALVE_2_GATE_OPEN,1},{"check",DI_CHECK_VALVE_2_GATE_CLOSED,0}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="67",state=100,moves=4,hold=0,path={{"Lin","R37P091",10,-1},{"PTP","R37P092",40,120},{"PTP","R37P093",40,-1},{"Lin","R37P094",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_CHECK_VALVE_2_FEED,0},{"check",DI_CHECK_VALVE_2_GATE_OPEN,0},{"check",DI_CHECK_VALVE_2_GATE_CLOSED,1},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="68",state=100,moves=1,hold=0,path={{"Lin","R37P095",10,-1}},before={},after={}},
  {edge="69",state=100,moves=1,hold=0,path={{"Lin","R37P096",10,-1}},before={},after={}},
  {edge="70",state=100,moves=0,hold=300,path={},before={{"check",DI_GRIPPER_OPEN,1}},after={{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}}},
  {edge="71",state=100,moves=1,hold=0,path={{"Lin","R37P095",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={}},
  {edge="72",state=110,moves=2,hold=0,path={{"PTP","R37P097",40,-1},{"Lin","R37P067",10,-1}},before={},after={}},
  {edge="73",state=110,moves=1,hold=0,path={{"PTP","R37P066",20,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1},{"settle",150},{"write",DO_GLUE_TRIGGER,1}},after={{"settle",150},{"write",DO_GLUE_TRIGGER,0}}},
  {edge="74",state=120,moves=3,hold=0,path={{"Lin","R37P098",10,-1},{"PTP","R37P099",40,120},{"PTP","R37P100",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={}},
  {edge="75",state=120,moves=2,hold=0,path={{"Lin","R37P101",10,-1},{"Lin","R37P102",10,-1}},before={{"check",DI_GRIPPER_CHECK_VALVE_POSITION,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="76",state=120,moves=1,hold=0,path={{"Lin","R37P103",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="77",state=130,moves=0,hold=300,path={},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1},{"settle",150},{"write",DO_CHECK_VALVE_PRESS,1}},after={}},
  {edge="78",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,0},{"check",DI_PRESS_INSERTED,1}}},
  {edge="79",state=130,moves=0,hold=300,path={},before={{"write",DO_CHECK_VALVE_PRESS,0}},after={}},
  {edge="80",state=130,moves=0,hold=300,path={},before={},after={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}}},
  {edge="81",state=150,moves=1,hold=0,path={{"PTP","R37P074",40,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
  {edge="82",state=150,moves=1,hold=0,path={{"Lin","R37P075",10,-1}},before={{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0},{"check",DI_FILTER_CLAMP_OPEN,0},{"check",DI_FILTER_CLAMP_CLOSED,1}},after={{"settle",150},{"write",DO_GRIPPER_CLOSE,1},{"check",DI_GRIPPER_OPEN,0},{"check",DI_GRIPPER_FILTER_POSITION,1},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0}}},
  {edge="83",state=140,moves=2,hold=0,path={{"Lin","R37P076",10,-1},{"Lin","R37P077",10,-1}},before={{"check",DI_GRIPPER_FILTER_POSITION,1},{"write",DO_CLAMP_CLOSE,0},{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0}},after={}},
  {edge="84",state=150,moves=1,hold=0,path={{"Lin","R37P078",10,-1}},before={{"check",DI_FILTER_CLAMP_OPEN,1},{"check",DI_FILTER_CLAMP_CLOSED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="85",state=160,moves=2,hold=0,path={{"PTP","R37P079",40,120},{"PTP","R37P080",40,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0}},after={}},
  {edge="86",state=160,moves=1,hold=0,path={{"Lin","R37P081",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,0},{"check",DI_GRIPPER_FILTER_POSITION,1}},after={}},
  {edge="87",state=160,moves=0,hold=350,path={},before={},after={{"write",DO_GRIPPER_CLOSE,0},{"check",DI_GRIPPER_OPEN,1},{"check",DI_GRIPPER_FILTER_POSITION,0},{"check",DI_GRIPPER_CHECK_VALVE_POSITION,0},{"check",DI_DRYING_POSITION_OCCUPIED,1}}},
  {edge="88",state=160,moves=1,hold=0,path={{"Lin","R37P082",10,-1}},before={{"check",DI_GRIPPER_OPEN,1}},after={}},
  {edge="89",state=170,moves=2,hold=0,path={{"PTP","R37P083",40,120},{"PTP","R37P084",40,-1}},before={},after={}},
  {edge="90",state=170,moves=1,hold=0,path={{"Lin","R37P085",10,-1}},before={},after={}},
  {edge="91",state=170,moves=1,hold=0,path={{"Lin","R37P086",10,-1}},before={{"check",DI_DRYING_POSITION_OCCUPIED,1}},after={}},
  {edge="92",state=170,moves=0,hold=650,path={},before={},after={{"check",DI_DRYING_POSITION_OCCUPIED,0}}},
  {edge="93",state=170,moves=1,hold=0,path={{"Lin","R37P087",10,-1}},before={},after={}},
  {edge="94",state=180,moves=2,hold=0,path={{"PTP","R37P104",40,120},{"PTP","R37P001",40,-1}},before={{"check",DI_GRIPPER_OPEN,1},{"check",DI_PRESS_HOME,1},{"check",DI_PRESS_INSERTED,0}},after={}},
}

-- R3.7 slave handshake. The enclosing chunk supplies R36_ROUTES, the
-- existing aliases and two M31 readers. No scan or motion occurs on load.
local r36_beat, r36_seen, r36_edge, r36_offer, r36_order, r36_result, r36_fault
local r36_serial, r36_pending = 0, false
local r37_done = 0

-- Reuse the two independent round-robin cursors from the R2 production source.
local function next_stock(di, ports, last)
    for offset = 0, #ports - 1 do
        local n = ((last or 0) + offset) % #ports + 1
        if di[ports[n] + 1] == 1 then return n end
    end
    return nil
end

local function r2_select(di, last_filter, last_valve)
    if di == nil then return nil, nil end
    local filter = next_stock(di, FILTER_DISPENSER_INPUTS, last_filter)
    local valve = next_stock(di, {DI_CHECK_VALVE_PICK_PRESENT, DI_CHECK_VALVE_2_STOCK_PRESENT}, last_valve)
    if not filter or not valve then return nil, nil end
    return filter, valve
end

-- Only the scanner selects and retires a route, once per product.
local function r37_pinned(a)
    if not a then return false end
    if not a.route then return a.filter==nil and a.valve==nil end
    return a.filter~=nil and a.valve~=nil and R36_ROUTES[a.filter]~=nil
        and R36_ROUTES[a.filter][a.valve]==a.route and type(a.route[1])=="table"
end

local function r37_stock(di,filter,valve)
    local feed=valve==1 and DI_CHECK_VALVE_PICK_PRESENT or DI_CHECK_VALVE_2_STOCK_PRESENT
    return di[FILTER_DISPENSER_INPUTS[filter]+1]==1 and di[feed+1]==1
end

local function r36_word(n)
    return type(n) == "number" and n % 1 == 0 and n >= 0 and n <= 65535
end

local function r36_cancel(code)
    r36_fault = code
    r36_order, r36_offer, r36_result = nil, nil, nil
end

-- Only the adapter holding the original token can report completion.
-- The token is an identity, not a mutable order or a motion permission.
local function r36_hmi_abort(token, code)
    if r36_pending or not r36_order or token ~= r36_order.token or not r36_word(code) or code == 0 then return false end
    r36_cancel(code)
    return true
end

local function r36_hmi_product(token, done)
    local a = r36_order
    if r36_pending or not a or token ~= a.token or done ~= a.done + 1 or done > a.target
        or (a.stop_at and done > a.stop_at + 1) then return false end
    a.done, r37_done = done, done
    return true
end

local function r36_hmi_complete(token, done)
    local a = r36_order
    if r36_pending or not a or token ~= a.token or done ~= a.done or (done < a.target and not a.stop_at) then return false end
    -- Retain the identity privately before the very first idle publication.
    -- A partial batch is closed by CO102, never offered as a fresh order.
    r36_result = {target=a.target, done=done, stop=a.stop_at~=nil}
    r37_hold = r36_result
    r36_order, r36_offer = nil, nil
    return true
end

-- HMI period 700 ms. As in r2_segments.lua, a gap of 2200 ms
-- requires another observed change, even if the value has changed on return.
local function r36_live(now, beat)
    if type(now) ~= "number" or not (now >= 0 and now < math.huge) or not r36_word(beat) then
        r36_seen, r36_edge, r36_beat, r36_offer = nil, nil, nil, nil
        return false
    end
    if not r36_seen or now < r36_seen or now - r36_seen >= 2200
        or (r36_edge and now - r36_edge >= 2200) then
        r36_edge, r36_offer = nil, nil
    elseif beat ~= r36_beat then
        if now <= r36_seen then
            r36_edge, r36_offer = nil, nil
        else
            r36_edge = now
        end
    end
    r36_seen, r36_beat = now, beat
    return r36_edge ~= nil
end

-- Extra return values (including a data/error pair) are not a scalar.
local function r36_one(...)
    if select("#", ...) == 1 then return (...) end
end

local function r36_read()
    local target = r36_one(ModbusSlaveReadAI(HMI_BATCH_TARGET, 1))
    local beat = r36_one(ModbusSlaveReadAI(HMI_HEARTBEAT, 1))
    local start = r36_one(ModbusSlaveReadDI(HMI_START_REQ, 1))
    local stop = r36_one(ModbusSlaveReadDI(HMI_STOP_REQ, 1))
    local estop = r36_one(ModbusSlaveReadDI(HMI_ESTOP_REQ, 1))
    local di = r36_one(m31_read_inputs())
    local coils = r36_one(m31_read_outputs())
    return {target=target, beat=beat, start=start, stop=stop, estop=estop, di=di, coils=coils}
end

local function r36_bit(value)
    return value == 0 or value == 1
end

local function r36_bits(bank, count)
    if type(bank) ~= "table" or #bank ~= count then return false end
    for i=1,count do if not r36_bit(bank[i]) then return false end end
    return true
end

local function r36_idle(coils)
    -- Only the low process bank and cabinet requests must be idle here.
    -- Stock, pressure, the actual route and the cycle permit are independent.
    for i=1,8 do if coils[i] ~= 0 then return false end end
    return coils[11] == 0 and coils[12] == 0 and coils[14] == 0
end

-- Fault path only. The scanner can relinquish its own confirmed glue high
-- once. Consume the callback before any more field access. Neither a lost
-- master reply nor a new session can be used to retry this operation.
local function r37_withdraw(at,previous)
    local a=r36_order
    if not r36_pending or r36_fault or not a or not a.withdrawGlue then return end
    local withdraw=a.withdrawGlue
    a.withdrawGlue=nil
    r36_fault=906
    if not r37_writeable() or not a.low or not previous
        or previous.start~=0 or previous.estop~=0 or not r36_bit(previous.stop)
        or (a.stop_at and previous.stop~=1) or not a.route or not r37_pinned(a)
        or previous.target~=a.target or not r36_word(previous.beat)
        or not r36_bits(previous.di,32) or not r36_bits(previous.coils,16) then return end
    local h=r36_read()
    if not r37_writeable() or r36_order~=a or not r36_pending or h.start~=0 or h.estop~=0
        or h.beat~=previous.beat or h.stop~=previous.stop or not r37_pinned(a) or h.target~=a.target
        or not r36_bits(h.di,32) or not r36_bits(h.coils,16) then return end
    for i=1,32 do if previous.di[i]~=h.di[i] then return end end
    for i=1,16 do if previous.coils[i]~=h.coils[i] then return end end
    if withdraw(at,h.di,h.coils) then previous.coils[DO_GLUE_TRIGGER+1]=0 end
end

local function r36_decide(now, h)
    local io = r36_bits(h.di, 32) and r36_bits(h.coils, 16)
    -- Only a continuously observed, unchanged HR101 can be distinguished
    -- from a bad read, a clock jump, a new writer or a stalled scanner.
    local frozen = r36_edge and r36_seen and r37_finite(now) and now>r36_seen
        and now-r36_seen<2200 and now-r36_edge>=2200 and h.beat==r36_beat
    local live = r36_live(now, h.beat)
    local valid = r36_bit(h.start) and r36_bit(h.stop) and r36_bit(h.estop)
    local a = r36_order
    local stop = h.stop == 1 or (a and a.stop_at ~= nil) or false
    -- A zero target clears only an idle offer. It cannot cancel an order.
    local empty = not a and not r37_hold and io and r36_idle(h.coils)
        and h.start==0 and h.stop==0 and h.estop==0 and h.target==0
    local code = r36_fault or 0
    if code == 0 then
        if h.estop == 1 then code = 991
        elseif r37_hold and (not live or h.start~=0 or h.target~=r37_hold.target
            or (r37_hold.stop and h.stop~=1)) then code=909
        elseif not io then code = 901
        elseif not valid or not r36_word(h.beat) or (a and not live) then code = 906
        elseif not empty and (not r36_word(h.target) or h.target < 1 or h.target > 250) then code = 907
        elseif a and not r37_pinned(a) then code = 908
        elseif a and h.target ~= a.target then code = 907
        elseif a and ((a.low and h.start == 1) or (a.stop_at and h.stop~=1)) then code = 909 end
    end

    -- A confirmed idle selection may be stopped before Start. Bind that
    -- request to the actual accepted order, never to an unconfirmed count.
    if code==0 and not a and not r37_hold and h.stop==1 and h.start==0 and live
        and r36_offer and r36_offer.accepted
        and r36_offer.target==h.target and r36_idle(h.coils) then
        r36_result={target=h.target,done=0,stop=true}
        r37_hold=r36_result
    end
    local phase, receipt, issued = "waiting", nil, false
    if code ~= 0 then
        if code==906 and frozen and a and a.withdrawGlue and io and valid
            and h.start==0 and h.estop==0 and h.target==a.target
            and a.route and r37_pinned(a) and not r36_fault then
            r37_withdraw(now,h)
        end
        if a then r36_cancel(code) end
        r36_offer, r36_result = nil, nil
        phase = "fault"
    elseif empty then
        r36_offer = nil
        phase = "unselected"
    elseif a then
        -- A cycle stop can only finish the product already in progress.
        -- Never replace its route or release the lock on a falling input.
        if stop and not a.stop_at then a.stop_at = a.done end
        if h.start == 0 then a.low = true end
        receipt, phase = a, stop and "stopping" or "locked"
    elseif r37_hold then
        r36_offer=nil
        if stop then r37_hold.stop=true else receipt=r37_hold end
        -- Keep the count echo at zero after a cycle stop. The original
        -- target and the completed counters still identify this order.
        phase="ended"
    elseif stop or not r36_idle(h.coils) then
        r36_offer = nil
        phase = stop and "stopped" or "busy"
    else
        local c = r36_offer
        local same = c and c.target == h.target
        if h.start == 0 then
            if not same then
                c = {beat=h.beat, target=h.target}
                r36_offer = c
            elseif live and c.beat ~= h.beat then
                c.accepted = true
            end
            if live and c.accepted then receipt, phase = c, "accepted" end
        else
            r36_offer = nil
            if same and live and c.accepted then
                r36_order = {token={}, target=h.target, done=0, state=40}
                r36_result, receipt, phase, issued = nil, r36_order, "locked", true
            end
        end
    end
    if r36_result and (not live or r36_result.target ~= h.target) then
        r36_result = nil
    end
    local done = r36_order and r36_order.done or r36_result and r36_result.done or r37_done
    local complete = r36_result ~= nil and done == r36_result.target
    return {
        phase=phase, accepted=phase=="accepted", start=issued, stop=stop, estop=h.estop==1,
        locked=r36_order~=nil, token=r36_order and r36_order.token or nil, fault=code,
        target=receipt and receipt.target or 0, route=r36_order and r36_order.route or nil,
        done=done, complete=complete, state=code~=0 and 910 or r36_order and r36_order.state or complete and 850 or (stop or receipt) and 30 or 20,
        live=live, comms=io and valid and live and code~=906 and code~=901, inputs=io and h.di or nil, outputs=io and h.coils or nil
    }
end

-- A bound write must pass the selected result check and independent readback.
local function r36_written(...)
    return select("#", ...) == 1 and (...) == true
end

-- FAIRINO resolves a single literal register alias per source line.
local function read_cell_comms_ok()
    return ModbusSlaveReadDO(CELL_COMMS_OK,1)
end
local function write_cell_comms_ok(v)
    if not r37_writeable() then return false end
    return r37_receipt("DO",read_cell_comms_ok,v,
        ModbusSlaveWriteDO(CELL_COMMS_OK,1,{v}))
end
local function read_cell_batch_target_echo()
    return ModbusSlaveReadAO(CELL_BATCH_TARGET_ECHO,1)
end
local function write_cell_batch_target_echo(v)
    if not r37_writeable() then return false end
    return r37_receipt("AO",read_cell_batch_target_echo,v,
        ModbusSlaveWriteAO(CELL_BATCH_TARGET_ECHO,1,{v}))
end
local function read_cell_ready()
    return ModbusSlaveReadDO(CELL_READY,1)
end
local function write_cell_ready(v)
    if not r37_writeable() then return false end
    return r37_receipt("DO",read_cell_ready,v,
        ModbusSlaveWriteDO(CELL_READY,1,{v}))
end
local function read_cell_running()
    return ModbusSlaveReadDO(CELL_RUNNING,1)
end
local function write_cell_running(v)
    if not r37_writeable() then return false end
    return r37_receipt("DO",read_cell_running,v,
        ModbusSlaveWriteDO(CELL_RUNNING,1,{v}))
end
local function read_cell_fault_active()
    return ModbusSlaveReadDO(CELL_FAULT_ACTIVE,1)
end
local function write_cell_fault_active(v)
    if not r37_writeable() then return false end
    return r37_receipt("DO",read_cell_fault_active,v,
        ModbusSlaveWriteDO(CELL_FAULT_ACTIVE,1,{v}))
end
local function read_cell_safety_ok()
    return ModbusSlaveReadDO(CELL_SAFETY_OK,1)
end
local function write_cell_safety_ok(v)
    if not r37_writeable() then return false end
    return r37_receipt("DO",read_cell_safety_ok,v,
        ModbusSlaveWriteDO(CELL_SAFETY_OK,1,{v}))
end
local function read_cell_glue_active()
    return ModbusSlaveReadDO(CELL_GLUE_ACTIVE,1)
end
local function write_cell_glue_active(v)
    if not r37_writeable() then return false end
    return r37_receipt("DO",read_cell_glue_active,v,
        ModbusSlaveWriteDO(CELL_GLUE_ACTIVE,1,{v}))
end
local function read_cell_clamp_closed()
    return ModbusSlaveReadDO(CELL_CLAMP_CLOSED,1)
end
local function write_cell_clamp_closed(v)
    if not r37_writeable() then return false end
    return r37_receipt("DO",read_cell_clamp_closed,v,
        ModbusSlaveWriteDO(CELL_CLAMP_CLOSED,1,{v}))
end
local function read_cell_gripper_ok()
    return ModbusSlaveReadDO(CELL_GRIPPER_OK,1)
end
local function write_cell_gripper_ok(v)
    if not r37_writeable() then return false end
    return r37_receipt("DO",read_cell_gripper_ok,v,
        ModbusSlaveWriteDO(CELL_GRIPPER_OK,1,{v}))
end
local function read_cell_batch_complete()
    return ModbusSlaveReadDO(CELL_BATCH_COMPLETE,1)
end
local function write_cell_batch_complete(v)
    if not r37_writeable() then return false end
    return r37_receipt("DO",read_cell_batch_complete,v,
        ModbusSlaveWriteDO(CELL_BATCH_COMPLETE,1,{v}))
end
local function read_cell_state()
    return ModbusSlaveReadAO(CELL_STATE,1)
end
local function write_cell_state(v)
    if not r37_writeable() then return false end
    return r37_receipt("AO",read_cell_state,v,
        ModbusSlaveWriteAO(CELL_STATE,1,{v}))
end
local function read_cell_fault_code()
    return ModbusSlaveReadAO(CELL_FAULT_CODE,1)
end
local function write_cell_fault_code(v)
    if not r37_writeable() then return false end
    return r37_receipt("AO",read_cell_fault_code,v,
        ModbusSlaveWriteAO(CELL_FAULT_CODE,1,{v}))
end
local function read_cell_cycle_count()
    return ModbusSlaveReadAO(CELL_CYCLE_COUNT,1)
end
local function write_cell_cycle_count(v)
    if not r37_writeable() then return false end
    return r37_receipt("AO",read_cell_cycle_count,v,
        ModbusSlaveWriteAO(CELL_CYCLE_COUNT,1,{v}))
end
local function read_cell_batch_done()
    return ModbusSlaveReadAO(CELL_BATCH_DONE,1)
end
local function write_cell_batch_done(v)
    if not r37_writeable() then return false end
    return r37_receipt("AO",read_cell_batch_done,v,
        ModbusSlaveWriteAO(CELL_BATCH_DONE,1,{v}))
end

local function r36_revoke()
    -- These are status words only. Try each invalidation even if an earlier
    -- return was negative. If a call throws, the scan stays pending.
    local comms = r36_written(write_cell_comms_ok(0))
    local target = r36_written(write_cell_batch_target_echo(0))
    return comms and target
end

local function r36_publish(s,at,h)
    local di, coils = s.inputs, s.outputs
    local function bit(value) return value and 1 or 0 end
    -- Do not leave a partial combination marked valid while changing it.
    if not r36_written(write_cell_comms_ok(0)) then return false end
    if not r36_written(write_cell_ready(0)) then return false end
    -- An accepted selection is still idle. Only a separate Start edge
    -- owns the order. The bit describes Lua cycle ownership, not motion.
    if not r36_written(write_cell_running(bit(s.locked))) then return false end
    if not r36_written(write_cell_fault_active(bit(s.fault ~= 0))) then return false end
    if not r36_written(write_cell_safety_ok(0)) then return false end
    -- An absent M31 image cannot demonstrate that a process signal fell.
    -- Leave the last bits untouched with COMMS_OK low and publish the fault.
    if coils and di then
        local glue = coils[DO_GLUE_TRIGGER + 1] == 1
        local clamp = di[DI_FILTER_CLAMP_CLOSED + 1] == 1
        local grip = di[DI_GRIPPER_FILTER_POSITION + 1] == 1 or di[DI_GRIPPER_CHECK_VALVE_POSITION + 1] == 1
        if not r36_written(write_cell_glue_active(bit(glue))) then return false end
        if not r36_written(write_cell_clamp_closed(bit(clamp))) then return false end
        if not r36_written(write_cell_gripper_ok(bit(grip))) then return false end
    end
    if not r36_written(write_cell_batch_complete(bit(s.complete))) then return false end
    if not r36_written(write_cell_state(s.state)) then return false end
    if not r36_written(write_cell_fault_code(s.fault)) then return false end
    if not r36_written(write_cell_cycle_count(s.done)) then return false end
    if not r36_written(write_cell_batch_done(s.done)) then return false end
    if not r36_written(write_cell_batch_target_echo(s.target)) then return false end
    if s.comms and not r36_written(write_cell_comms_ok(1)) then return false end
    -- Same 16-bit sequence and AO5 as hmi_publish_status in the gripper
    -- export. Keep the candidate private until the last write was read back.
    local next_beat = r36_serial + 1
    if next_beat > 65535 then next_beat = 0 end
    local function confirmBeat(...)
        -- Only an explicit rejection with the last acknowledged value
        -- still present qualifies. No nil, missing or ambiguous reply.
        local function readBeat() return ModbusSlaveReadAO(CELL_ROBOT_HEARTBEAT,1) end
        if s.locked and s.live and s.fault==0 and r36_order and r36_order.withdrawGlue
            and r37_io.AO=="true" and select("#",...)==1 and (...)==false
            and r37_writeable() and r36_one(readBeat())==r36_serial then
            r37_withdraw(at,h)
        end
        return r37_receipt("AO",readBeat,next_beat,...)
    end
    if not r36_written((r37_writeable() and confirmBeat(ModbusSlaveWriteAO(CELL_ROBOT_HEARTBEAT, 1, {next_beat})))) then return false end
    r36_serial = next_beat
    return true
end

local function r36_interrupted()
    r36_cancel(906)
    r36_seen, r36_edge, r36_beat = nil, nil, nil
    return {phase="fault", published=false, start=false, accepted=false, locked=false,
        live=false, comms=false, fault=906, state=910, target=0, done=r37_done,
        complete=false, heartbeat=r36_serial}
end

local function r36_hmi_poll(now_ms)
    -- Set before the first field call. A thrown error escapes the scan.
    -- No callback can reuse the previous token while the scan is incomplete.
    -- If the interpreter runs another scan, withdraw the stale receipt
    -- first and retain the fault. This marker is local to this Lua chunk.
    local incomplete = r36_pending
    r36_pending = true
    if incomplete then
        local failed = r36_interrupted()
        if not r36_revoke() then return failed end
    end
    local h = r36_read()
    local s = r36_decide(now_ms,h)
    if not r36_publish(s,now_ms,h) then
        local failed = r36_interrupted()
        r36_revoke()
        return failed
    end
    -- A valid reply can arrive after the HR101 edge has expired even
    -- when the current scan still fits its own deadline. Never refresh
    -- authority with this late publication or wait for another command.
    if s.locked and s.live and r36_order and r36_order.withdrawGlue and r36_edge
        and r37_writeable() and r37_io.elapsed(r36_edge)>=2200 then
        r37_withdraw(now_ms,h)
        r36_pending=false
        return r36_interrupted()
    end
    s.published, s.heartbeat = true, r36_serial
    r36_pending = false
    return s
end


-- One asynchronous boundary for each original group of blended targets.
-- No hardware implementation here. Only a separate adapter can accept a group.
-- A successful submission is not arrival. Never split the first via point out
-- of its original group or accept an old reply from a different group.
local function r36_path(context, token, route, index, step, sample)
    local targets = {}
    local path = step.path
    if not path or #path == 0 or #path ~= step.moves then return 904 end
    for i, t in ipairs(path) do
        targets[i] = {kind=t[1], point=t[2], speed=t[3], blend=t[4]}
    end
    local last = path[#path]
    if last[4] ~= -1 then return 904 end
    local start = context.clock()
    if type(start)~="number" or not(start>=0 and start<math.huge) then return 906 end
    local key = {}
    local function valid(t)
        return type(t)=="number" and t>=start and t-start<context.segmentTimeoutMs
    end
    if context.enqueue(key,token,route,index,step.edge,targets) ~= true then return 904 end
    while true do
        local di, err, sampledAt = sample()
        if err ~= 0 then return err end
        local at = context.clock()
        if not valid(at) then return 906 end
        local status = context.arrival(key, sampledAt, di)
        local now = context.clock()
        if not valid(now) or now<at or now-at>=2200 then return 906 end
        if type(status) ~= "table" or status.key ~= key then return 904 end
        if status.phase=="noStock" and index==1 and status.completed==0 then return 800 end
        if status.phase=="cancelled" and index==1 and status.completed==0 then return 0,true end
        if status.phase == "arrived" then
            if status.last ~= last[2] or status.completed ~= #path or status.stopped ~= true
                or status.queue ~= 0 or status.fault ~= false or status.atTarget ~= true
                or status.tableSha ~= R36_TABLE_SHA then return 904 end
            return 0
        end
        if status.phase ~= "pending" or status.fault ~= false then return 904 end
        if context.wait(50) ~= true or context.clock() <= now then return 906 end
    end
end


-- R3.7 process adapter. Only local functions; no automatic execution.
-- No physical motion binding, safety permit or automatic recovery in this
-- source. Protocol status alone is not authority to energize anything.
-- The caller owns fault handling, the motion boundary and process timing.
local r36_consumed
local function r36_m31_order(order, context)
    local x = context
    if type(order) ~= "table" or not order.start or not order.locked
        or not order.token or order.token == r36_consumed or not order.published
        or type(x) ~= "table" or type(x.clock) ~= "function" or type(x.permit) ~= "function"
        or type(x.enqueue) ~= "function" or type(x.arrival) ~= "function" or type(x.wait) ~= "function"
        or type(x.origin) ~= "function" or type(x.segmentTimeoutMs) ~= "number"
        or not (x.segmentTimeoutMs > 0 and x.segmentTimeoutMs < math.huge)
        or not r36_order or order.token ~= r36_order.token or order.target ~= r36_order.target
        or order.route~=nil or r36_order.route~=nil or not r37_pinned(r36_order)
        or r36_order.done~=0 or r37_done~=0 then return 904 end
    local token, target = order.token, order.target
    local last_filter,last_valve,route
    r36_consumed = token
    local expected = {0,0,0,0,0,0,0,0}
    local last, stopping, done = nil, false, 0
    -- Trial input width only, never the dose. Count from confirmed high.
    -- The dispenser owns the timing of any already accepted dispense.
    local triggerMs, pulseAt, pulsePiece = 150, nil, nil
    local function fail(code)
        r36_hmi_abort(token, code)
        return code, done
    end
    -- A confirmed high belongs only to this order. Withdraw just this
    -- command on a qualified fault if the same independent permit and M31
    -- measurements are still valid. No generic off, retry or reactivation.
    local function withdrawGlue(at,di,coils)
        local pos=DO_GLUE_TRIGGER+1
        if not r36_pending or not r36_order or r36_order.token~=token
            or expected[pos]~=1 or coils[pos]~=1 or di[DI_AIR_PRESSURE_OK+1]~=1
            or coils[READBACK_DO_ROBOT_POWER+1]~=1 or coils[READBACK_DO_ACCESS_REQUEST+1]~=0
            or coils[READBACK_DO_MONITORED_RESET+1]~=0 or coils[READBACK_DO_NEW_START+1]~=0 then return end
        for i=1,8 do if coils[i]~=expected[i] then return end end
        for _,group in ipairs(R36_PAIRS) do
            local high=0
            for _,address in ipairs(group) do high=high+di[address+1] end
            if high>1 then return end
        end
        if x.permit(token)~=true then return end
        local now=x.clock()
        if not r37_finite(now) or now<at or now-at>=2200 or not r37_writeable()
            or r37_io.elapsed(at)>=2200 then return end
        -- set_output verifies both the exact reply and a fresh bank read.
        -- On ambiguity retain the last high indication. Never infer low.
        if set_output(DO_GLUE_TRIGGER,false) and r37_writeable() then
            expected[pos],coils[pos]=0,0
            return true
        end
    end
    local function sample()
        local now = x.clock()
        if type(now) ~= "number" or now ~= now or now < 0
            or (last and (now < last or now-last >= 2200)) then return nil, 906 end
        last = now
        local s = r36_hmi_poll(now)
        if not s.published or not s.live or s.estop or s.fault ~= 0 or not s.locked
            or s.token ~= token or s.route ~= route or not r37_pinned(r36_order)
            or s.target ~= target then return nil, s.fault ~= 0 and s.fault or 906 end
        stopping = stopping or s.stop
        local di, coils = s.inputs, s.outputs
        if not di or not coils then return nil, 901 end
        if di[DI_AIR_PRESSURE_OK+1] ~= 1 then return nil, 211 end
        for _, group in ipairs(R36_PAIRS) do
            local high = 0
            for _,address in ipairs(group) do high = high + di[address+1] end
            if high > 1 then return nil, 902 end
        end
        for i=1,8 do if coils[i] ~= expected[i] then return nil, 905 end end
        if coils[READBACK_DO_ROBOT_POWER+1] ~= 1 or coils[READBACK_DO_ACCESS_REQUEST+1] ~= 0
            or coils[READBACK_DO_MONITORED_RESET+1] ~= 0 or coils[READBACK_DO_NEW_START+1] ~= 0
            or x.permit(token) ~= true then return nil, 990 end
        -- A complete but delayed reply cannot authorize the next operation.
        local received=x.clock()
        if type(received)~="number" or not r36_edge or not(received>=now and received-r36_edge<2200)
            or r36_pending or not r36_order or token~=r36_order.token then return nil,906 end
        -- Same scanner as all other writes. No blocking wait before the turn.
        -- On ambiguous write/readback abort, never repeat either edge.
        if pulseAt then
            if received<pulseAt or pulsePiece~=done or expected[DO_GLUE_TRIGGER+1]~=1 then return nil,906 end
            if received-pulseAt>=triggerMs then
                r36_order.withdrawGlue=nil
                if not set_output(DO_GLUE_TRIGGER,false) then return nil,903 end
                expected[DO_GLUE_TRIGGER+1]=0
                pulseAt=nil
            end
        end
        return di, 0, now
    end
    -- Reuse the gripper's guarded_wait cadence. The auxiliary task remains
    -- the sole publisher. Include scan time in the original minimum dwell.
    local function delay(ms)
        local before=x.clock()
        if not r37_finite(before) or before<0 then return 906 end
        local at=before
        while at-before<ms do
            local slice=math.min(50,math.ceil(ms-(at-before)))
            if x.wait(slice)~=true then return 906 end
            local woke=x.clock()
            if not r37_finite(woke) or woke-at<slice or woke-at>=2200 then return 906 end
            local _,code=sample()
            if code~=0 then return code end
            at=x.clock()
            if not r37_finite(at) or at<woke or at-woke>=2200 then return 906 end
        end
        return 0
    end
    local function actions(list)
        local i=1
        while i<=#list do
            local action=list[i]
            if action[1]=="check" then
                -- Compare each set of simultaneous expectations to one
                -- FC02 image. A model's di[n] assignments never enter here.
                local first=i
                while i<=#list and list[i][1]=="check" do i=i+1 end
                local began=x.clock()
                while true do
                    local di,code=sample()
                    if not di then return code end
                    local missing=nil
                    for j=first,i-1 do
                        local a=list[j]
                        if di[a[2]+1]~=a[3] then missing=a[2] break end
                    end
                    if not missing then break end
                    if x.clock()-began>=3000 then return 200+missing end
                    if x.wait(50)~=true then return 906 end
                    if x.clock()<=last then return 906 end
                end
            elseif action[1]=="settle" then
                local code=delay(action[2])
                if code~=0 then return code end
                i=i+1
            elseif action[1]=="write" then
                local port,value=action[2],action[3]
                if not R36_PROCESS_PORTS[port] or (value~=0 and value~=1) then return 903 end
                local di,code=sample()
                if not di then return code end
                -- Exactly one existing single-coil alias, then FC01.
                -- Do not resend a failed command or rewrite a whole bank.
                if port==DO_GLUE_TRIGGER and value==0 then
                    -- The old end-of-turn action is a low check only.
                    if pulseAt or pulsePiece~=done or expected[port+1]~=0 then return 905 end
                else
                    if port==DO_GLUE_TRIGGER then
                        if pulseAt or pulsePiece==done or expected[port+1]~=0 then return 905 end
                        pulsePiece=done
                    end
                    if not set_output(port,value==1) then return 903 end
                    expected[port+1]=value
                    if port==DO_GLUE_TRIGGER then
                        r36_order.withdrawGlue=withdrawGlue
                        pulseAt=x.clock()
                        if not r37_finite(pulseAt) or pulseAt<last or pulseAt-last>=2200 then return 906 end
                    end
                end
                i=i+1
            else return 904 end
        end
        return 0
    end
    while done < target do
        local di,code=sample()
        if not di then return fail(code) end
        if stopping then break end
        if not r2_select(di,last_filter,last_valve) then return fail(800) end
        -- Check the pinned table, frame and Start anew for every product.
        if x.origin(token, R36_TABLE_NAME, R36_TABLE_SHA, R36_VM_SHA, "R37P001", 0, 0) ~= true then
            return fail(904)
        end
        code=actions(R36_INITIAL)
        if code~=0 then return fail(code) end
        di,code=sample()
        if not di then return fail(code) end
        if stopping then break end
        local filter,valve=r2_select(di,last_filter,last_valve)
        if not filter then return fail(800) end
        route=R36_ROUTES[filter][valve]
        if not route or not route[1] then return fail(908) end
        r36_order.filter,r36_order.valve,r36_order.route=filter,valve,route
        local cancelled=false
        for index,step in ipairs(route) do
            if r36_pending or not r36_order or token~=r36_order.token then return fail(904) end
            r36_order.state=step.state
            code=actions(step.before)
            if code~=0 then return fail(code) end
            di,code=sample()
            if not di then return fail(code) end
            if index==1 then
                if stopping then cancelled=true; break end
                if not r37_stock(di,filter,valve) then return fail(800) end
            end
            if step.hold>0 then
                code=delay(step.hold)
                if code~=0 then return fail(code) end
            else
                local withdrawn
                code,withdrawn=r36_path(x,token,route,index,step,sample)
                if code~=0 then return fail(code) end
                if withdrawn then
                    if not stopping or index~=1 then return fail(904) end
                    cancelled=true
                    break
                end
            end
            di,code=sample()
            if not di then return fail(code) end
            code=actions(step.after)
            if code~=0 then return fail(code) end
        end
        if cancelled then break end
        di,code=sample()
        if not di then return fail(code) end
        for i=1,8 do if expected[i]~=0 then return fail(905) end end
        if not r36_hmi_product(token,done+1) then return fail(904) end
        done=done+1
        last_filter,last_valve=filter,valve
        route=nil
        r36_order.route,r36_order.filter,r36_order.valve=nil,nil,nil
        if stopping then break end
    end
    if not r36_hmi_complete(token,done) then return fail(904) end
    return 0,done
end


-- One scan from an external scheduler. No automatic call at load or restart.
-- Adapters, including the clock and a separately validated motion context,
-- are not supplied by this chunk. The scheduler must keep servicing faults.
local function r36_service(context)
    if type(context)~="table" or type(context.clock)~="function" then return nil,904 end
    local scan = r36_hmi_poll(context.clock())
    if not scan.published or scan.fault ~= 0 then
        return scan, scan.fault ~= 0 and scan.fault or 906
    end
    if not scan.start then return scan,0 end
    local code,done = r36_m31_order(scan,context)
    if code ~= 0 then r36_hmi_abort(scan.token,code) end
    -- If the session or publication channel failed, a second scan cannot
    -- repair the missing fault report. Leave the failure latched locally.
    if not r37_writeable() then return nil,code~=0 and code or 906 end
    local after = r36_hmi_poll(context.clock())
    if not after.published or after.fault~=0 then
        return after, after.fault ~= 0 and after.fault or 906
    end
    if code~=0 or after.locked or after.start or after.done~=done then
        return after, code~=0 and code or 904
    end
    return after,0
end

local R37_PROGRAM="R37_AUTO.lua"
local R37_FIRST_ONLY=false
local R37_SCAN=r36_service
local R37_AXES={
    R37P001={0,-90,105.00000000000001,0,14.999999999999998,-14.999999999999998},
    R37P002={-50.30867599186731,-99.40249048002384,133.44734260585685,-45.555590499622305,-50.31842967746352,-62.33900895371534},
    R37P003={-105.3969781292701,-92.638345980149,122.13175167969716,-119.49340503269303,-89.99999965358572,-120.36990927635198},
    R37P004={-105.39698275525988,-90.70458651195322,124.18091260186515,-123.47635642170773,-89.99999540692714,-120.3699153091551},
    R37P005={-105.3969827552681,-87.69197067800151,126.65495482526094,-128.96301447905523,-89.99999540692728,-120.36991530916333},
    R37P006={-103.56283415007346,-99.9810504046177,138.8386474541994,-127.05759640348161,-89.99946244450577,-118.53576712289652},
    R37P007={-101.72970391885033,-87.41617977845257,151.98765883394805,-154.57147826983513,-89.99999967666493,-116.70263506335613},
    R37P008={-104.61689079124926,-87.62994030483057,152.22457807905923,-154.59463697327928,-89.99999971664877,-119.58982193575505},
    R37P009={-104.61689074200929,-93.16134574390472,150.96310169808498,-147.80175582355866,-89.99999970127182,-119.58982189017827},
    R37P010={-45.36894773855834,-94.14511019420206,106.05170313264854,-80.22762822115988,-102.81503353810565,27.05946891315752},
    R37P011={-30.242192906536687,-79.23879537723212,120.2222394480662,-40.98344635829706,-127.24218575770438,164.9999986107358},
    R37P012={-30.24219290135542,-65.90141054786285,124.80514390855748,-58.90373555268334,-127.24218571552052,164.99999867045318},
    R37P106={-30.242192939867966,-73.7827358563277,122.8399839537407,-49.05725115340012,-127.24218602888851,164.99999814489396},
    R37P107={-37.55059363709074,-78.39497419775248,121.26236037795599,-58.34305328910735,3.953840860524518,30.47694420591723},
    R37P108={-43.78617138945686,-52.91946864405992,119.75699161958059,-66.83753415688605,136.21381491131325,-105.00000785257122},
    R37P058={-45.7378091108455,-52.262832490463744,118.0323854754613,-65.76955936371733,134.2621832360257,-105.00000432379737},
    R37P059={-42.76631448098038,-53.225454321457285,120.57113179200148,-67.34573088167575,137.23362853891925,-105.00003765324769},
    R37P060={-21.14028131302511,-81.9793607910484,126.38425186537062,11.280189163229506,93.04220832119539,21.393684182355447},
    R37P061={-17.420431156969673,-81.56962985841507,139.26131162479692,32.30831808461027,89.99999923041298,57.5795682674044},
    R37P062={-17.420439234506247,-77.49949861689784,140.1556360095038,27.34386217039211,89.99999699925942,57.57955848149531},
    R37P063={-17.42043201486861,-82.34935198800615,139.05274671760787,33.29660264030855,89.99999877914541,57.579567987094094},
    R37P064={-17.42043193239637,-76.93652067654413,140.25570395667597,26.68081382099342,89.99999879516831,57.57956806676478},
    R37P065={-4.916675656939884,-79.55331159548385,137.26840725817607,32.284900870606116,90.0000031345754,160.12885454798885},
    R37P066={-3.393773146002783,-79.359322057349,136.9138332293445,32.44548549020979,90.00000306444568,174.99849936680735},
    R37P067={-3.393773146002783,-79.359322057349,136.9138332293445,32.44548549020979,90.00000306444568,-174.99849936680735},
    R37P068={-5.837900782821351,-79.66440060088827,137.47364187240245,32.19075526391133,90.00000382103329,-166.87530820073346},
    R37P069={-35.42677825365333,-94.57139737868947,130.71208559261714,53.85930827725081,89.9999870082423,-168.6777568371751},
    R37P070={-65.0180547038366,-97.51229538828184,123.97894874659848,63.53334308963513,89.99997019530319,-170.48260445296808},
    R37P071={-65.01811665620308,-92.2013206045861,129.4653456983167,52.73597135425346,89.99997019529941,-170.48266640533456},
    R37P072={-65.01810697520159,-90.08622750091273,130.96068916762388,49.12553824949101,89.99999972910848,-155.48264368126922},
    R37P073={-65.01812251419962,-98.41015306101566,122.6419794007514,65.76815538914326,89.99998670576744,-155.48265921141333},
    R37P074={-33.81386780066671,-78.93393374172523,118.08284357295862,-39.14891745281417,-123.81387195334945,-15.000004225476024},
    R37P075={-33.81386716878824,-64.47249565261356,123.25065066453114,-58.778164283760276,-123.81387170312806,-15.000005135201013},
    R37P076={-33.506177376837954,-64.61154976968452,123.3738613201519,-58.76232078921241,-123.50618191117779,-15.000005075486634},
    R37P077={-32.63536501168473,-65.147809623691,123.68396105748668,-58.53615639381606,-122.63537040953426,-15.00000277136483},
    R37P078={-32.63529192863812,-79.30272814884144,118.54815092667415,-39.24543248079868,-122.6352966582921,-15.000005210772702},
    R37P079={-47.26038299454472,-101.72217468435437,116.21803701301246,-47.09626836782514,-20.238805074377332,-15.213643259281694},
    R37P080={-54.98205980331928,-64.80002432865001,124.65571727033604,-59.85566614522169,35.01795347856173,-15.000020820830867},
    R37P081={-42.562525044098045,-70.03233776551686,134.5188265889855,-64.48633677359386,47.43747920749558,-15.000180916066677},
    R37P082={-42.56253325322827,-83.71647161055714,130.84259352296434,-47.126076549732375,47.437464002771655,-15.000030521732572},
    R37P083={-42.42183688342291,-116.980574871189,127.38154087984212,-43.19245533787403,37.945710045594836,-11.175341755634681},
    R37P084={-43.08969912215215,-61.57366509146555,100.95996359388049,-99.56392830897737,-62.003495156712226,24.314333375117823},
    R37P085={-41.11837520032607,-63.09515181833572,103.74793044314265,-101.76262039748782,-61.03697236894909,26.26906441556183},
    R37P086={-37.04964825637843,-65.64638208354391,108.52482963144273,-106.05898342140716,-59.1349950795579,30.419314444288215},
    R37P087={-39.0813482171337,-64.46407897064076,106.28796676426198,-103.94561429648806,-60.06848665141748,28.327076032656},
    R37P104={-23.446097215690425,-95.94983335869713,100.93600909992627,-66.56813793645887,-32.9065279269639,15.132079374961583},
    R37P089={15.950766747108103,-52.919469328854696,119.75700309609154,-66.83758341312343,15.950777677624497,-104.24995302249219},
    R37P090={18.575689421739966,-52.262832831239166,118.03239167383485,-65.76958432320431,18.57569565745936,-104.24997625498293},
    R37P091={14.59945637503563,-53.22548164196237,120.57128044872424,-67.34611316392166,14.599501482468108,-104.24969912263434},
    R37P092={-5.994088006344682,-76.25963739858109,128.57020596138386,-7.590608640056377,55.21849512182455,-109.40882344168298},
    R37P093={-17.420428959648838,-80.24395763055966,139.58719440607175,30.656762113722635,89.99999990176,-121.09016232605619},
    R37P094={-17.420429454879578,-77.49949233916439,140.15562118209897,27.343868988544084,89.99999982938921,-121.09016269227521},
    R37P095={-17.420432014868716,-82.34935198800666,139.05274671760785,33.29660264030776,89.9999987791451,-121.09016550215661},
    R37P096={-17.42043193239641,-76.93652067654531,140.25570395667552,26.680813820994217,89.99999879516811,-121.09016542248591},
    R37P097={-4.916675014799685,-79.55331145015023,137.26840707175532,32.284900932503525,90.00000338930737,-166.08733077893422},
    R37P098={-5.837904093821884,-79.66440135257837,137.47364283322008,32.19075494602384,90.00000251745182,159.16988051571153},
    R37P099={-35.426780421267296,-94.5713973259244,130.71208561221843,53.85930854089778,89.99998671959678,141.84333653221069},
    R37P100={-65.01805572807783,-97.51229453273994,123.97894782475042,63.53334393671125,89.99997092162025,124.51439356934478},
    R37P101={-65.01811598998856,-92.20131976171486,129.46534502135663,52.73597196911052,89.99997092161733,124.51433330743403},
    R37P102={-65.01810602907791,-90.08622729208957,130.96068895251878,49.12553824209469,90.00000014106803,109.51435620224719},
    R37P103={-65.01812156806552,-98.41015283303665,122.64197920653615,65.76815534170443,89.9999871177366,109.51434067211429},
    R37P105={-66.13636254323875,-97.52750989618937,132.4089501816837,-93.30376623914309,-61.68165487242505,-81.11457361328672},
    R37P015={-90.50181412637181,-91.14568577034855,120.69669223270218,-119.55100663489644,-89.99999994023838,-105.47474523605631},
    R37P016={-90.5018151245562,-89.24126844289808,122.71323351043876,-123.47197435214485,-90.0000000538881,-105.47474523770632},
    R37P017={-90.50181512455413,-86.2862784768413,125.14340262570724,-128.85713343347012,-90.00000005388816,-105.47474523770421},
    R37P018={-86.3294004973201,-88.71154446332575,129.06458003427204,-135.3530355162573,-90.00121405667791,-101.30240299135333},
    R37P019={-82.15715005685415,-76.28297228617181,137.43156131843259,-151.14858904445632,-90.00000001198717,-97.13008116405123},
    R37P020={-84.34247806958713,-76.829269548313,138.2623432615784,-151.4330737259091,-90.00000001151352,-99.31540917678421},
    R37P021={-84.34247807905804,-80.70387448766702,137.3685471266033,-146.66467277383717,-89.99999999914421,-99.31540918756731},
    R37P022={-73.98721534791198,-89.27068508518524,125.4488339890751,-144.48874098809557,-95.16109709296772,-89.79247769922803},
    R37P023={-73.98721538657412,-86.88868350163676,127.20513830134006,-148.6270487673817,-95.16109706846979,-89.79247788969923},
    R37P024={-73.98721538654858,-82.13068080899019,129.78762418469543,-155.96753734338586,-95.16109706848088,-89.79247788967636},
    R37P025={-67.60098718400084,-74.33118127156389,128.53647123691314,-161.8609173319977,-97.13464052775998,-83.68336465884163},
    R37P026={-66.72577371010766,-63.104701895686276,130.56145522863937,-179.98011310336682,-99.3683667590111,-83.56816915807147},
    R37P027={-68.55934457648152,-63.62520700006293,131.91844535859963,-181.08506618298287,-98.6619784789963,-85.2813902533906},
    R37P028={-68.55935344137936,-68.56244281849823,131.52389978137276,-175.75332341839416,-98.6619666663247,-85.2814044150772},
    R37P029={-45.36989220540501,-92.34973160674478,106.05403695856225,-82.0255402798212,-102.81538242793268,27.058568828853154},
    R37P030={69.44834784578929,-95.17271453389836,124.13809919565071,-118.96538410316961,-89.99999813327274,-125.57872096222741},
    R37P031={69.44834379997103,-93.21893521709559,126.25564208260067,-123.03672755578296,-89.999997275081,-125.5787246619359},
    R37P032={69.44834379995866,-89.28632459014051,129.42346815190453,-130.13716425204188,-89.99999727508097,-125.57872466194824},
    R37P033={55.75755197853897,-90.57491256970246,145.76927294103464,-145.19435936322037,-89.99999855390922,-139.26951677263432},
    R37P034={53.29317379959959,-87.3378188361635,149.63322227264842,-152.29540229112058,-89.99999846973881,-141.73389501139866},
    R37P035={55.59965887832617,-87.91590277063425,150.26675425269772,-152.3508503992123,-89.99999842488357,-139.42740993267208},
    R37P036={55.53375499989618,-93.45962457216162,148.95035768610234,-145.49073273115462,-89.9999984115672,-139.49331381846798},
    R37P037={1.6960708182874427,-90.75755477846471,119.87049390860068,-70.18001260782681,-109.19260835929832,-65.91864939956288},
    R37P038={-33.25875789532151,-78.94153660743432,118.42061045901508,-39.47907693532466,-123.25875879117237,-15.000001700879064},
    R37P039={-33.2587578881347,-65.14912743565613,123.40956449039615,-58.260440044444444,-123.25875874904817,-15.000001647723881},
    R37P040={-33.258757905164586,-72.85375308612797,121.4750663417017,-48.62131652935514,-123.25875884849837,-15.000001805170825},
    R37P109={-39.051628597691646,-77.90927888202779,120.54077435235955,-57.942275285655306,5.952691961397886,-59.687349152509604},
    R37P110={-8.313601712485076,-65.77225982175929,120.29178904586024,-57.51747454460757,-53.31351208318861,-59.62911574615861},
    R37P041={55.827789644013535,-91.28283436323424,120.51454435172967,-119.2317132349134,-89.99999932128645,-139.1992791931109},
    R37P042={55.827788901254465,-89.39947770995194,122.54476892761768,-123.14529930481027,-89.9999984012161,-139.19928045107847},
    R37P043={55.8277889012212,-85.65628366277782,125.56462432716964,-129.90834875153638,-89.9999984012161,-139.19928045111178},
    R37P044={46.695917107007446,-75.2808802536216,133.189468831608,-147.90859154888983,-89.999998907271,-148.33115173262428},
    R37P045={48.21699559215707,-76.01468741601585,134.29356942728552,-148.27888501013234,-89.99999898651785,-146.8100732474747},
    R37P046={48.17928503054848,-79.64955282674859,133.38168956760478,-143.73213987388937,-89.99999897263096,-146.84778381026527},
    R37P047={37.64895833502913,-87.500612033419,126.60935340675945,-148.52338745375513,-66.66986950720515,-153.3327576521381},
    R37P048={37.6489586889663,-84.92946069417383,128.22917195538847,-152.71436132685642,-66.66986933137804,-153.33275573228204},
    R37P049={37.648958688966104,-79.87675918438806,130.5490129537524,-160.08690383500598,-66.66986933137791,-153.33275573228218},
    R37P050={13.44828176545171,-78.74158431714888,148.2455443157455,-163.01996357415175,-51.33282385059145,-139.4770281343228},
    R37P051={25.63289237066147,-45.67216620313396,130.91527204111782,-212.05995487957418,-38.650338295228025,-151.21419964078373},
    R37P052={26.564435454449416,-45.57203983731527,132.46647041488396,-214.6289114616872,-39.21455862714349,-150.03458688036235},
    R37P053={26.564435161766724,-51.08010779163963,133.52925230362357,-210.1836198649839,-39.214558947560384,-150.03459194886682},
    R37P054={1.69502189149346,-88.96256668889335,119.87115956523192,-71.9759062247593,-109.19339918681672,-65.91937904140794},
}
-- Single local session, never called at file load. Main owns all motion.
-- The auxiliary task owns the existing order scanner and process I/O.
-- Host-supplied primitives and independent authority are deliberately absent.
-- No calls to Start, Enable, Reset or any fallback command.
local r37_used=false
local function r37_serve(b)
    if r37_used then return nil,909 end
    r37_used=true
    if type(b)~="table" or b.program~=R37_PROGRAM or not b.session then return nil,904 end
    for _,k in ipairs({"clock","current","pause","wait","permit","frame",
        "resolve"}) do
        if type(b[k])~="function" then return nil,904 end
    end
    if not R37_FIRST_ONLY and type(b.observed)~="function" then return nil,904 end
    local session,clock=b.session,b.clock
    local limit,age,tol=b.segmentTimeoutMs,b.maxFrameAgeMs,b.toleranceDeg
    if not r37_finite(limit) or limit<=0 or not r37_finite(age) or age<=0 or age>=2200
        or not r37_finite(tol) or tol<=0 or tol>0.02 then return nil,904 end
    local last,active,problem,aux,task,token,result=nil,true,0,false,nil,nil,nil
    local polled
    local function fail(code)
        if active then active=false; problem=code end
        return false
    end
    local function current()
        if not active or b.session~=session or b.program~=R37_PROGRAM or
            b.current(session,R37_PROGRAM,R36_TABLE_NAME,R36_TABLE_SHA,R36_VM_SHA)~=true then
            return fail(990)
        end
        local now=clock()
        if not r37_finite(now) or now<0 or (last and (now<last or now-last>=2200))
            or (polled and now-polled>=2200) or (task and now-task.begin>=limit) then return fail(906) end
        last=now
        return true
    end
    local function permit(t)
        if not t or (token and t~=token) or not current() or b.permit(t)~=true then return fail(990) end
        token=t
        return current()
    end
    local function validAbi(name) return name=="true" or name=="void" or name=="detect" end
    if not (validAbi(b.AO) or b.AO=="one") or not (validAbi(b.DO) or b.DO=="one") or (not R37_FIRST_ONLY and not validAbi(b.M))
        or b.motionResult~="one-number" or not current() then return nil,904 end
    r37_io={AO=b.AO,DO=b.DO,M=b.M,current=current,elapsed=function(t) return last-t end,
        invalid=function() return fail(906) end}
    local x={permit=permit,segmentTimeoutMs=limit}
    function x.clock()
        local t=clock()
        if not current() then return -1 end
        polled=t
        return t
    end
    local frameId,frameAt
    -- Frames must be sampled anew, from this session and after dispatch.
    -- No phase, successful return or elapsed timer can replace this check.
    local function measure(key)
        local f=b.frame(key)
        if not current() or type(f)~="table" or f.session~=session or f.key~=key
            or f.tableSha~=R36_TABLE_SHA or f.tool~=0 or f.work~=0 or f.fault~=false
            or not r37_finite(f.at) or f.at<0 or f.at>last or last-f.at>=age
            or not r37_finite(f.id) or f.id<0 or f.id%1~=0
            or (frameId and (f.id<=frameId or f.at<=frameAt))
            or not r37_finite(f.queue) or f.queue<0 or f.queue%1~=0
            or type(f.stopped)~="boolean" or type(f.joints)~="table" or #f.joints~=6 then
            return fail(904)
        end
        for i=1,6 do if not r37_finite(f.joints[i]) then return fail(904) end end
        local function samePosition(...)
            if select("#",...)~=6 then return false end
            for i=1,6 do
                local angle=select(i,...)
                if not r37_finite(angle) or math.abs(angle-f.joints[i])>tol then return false end
            end
            return true
        end
        if not samePosition(GetActualJointPosDegree(1)) or not current() or last-f.at>=age then return fail(904) end
        frameAt,frameId=f.at,f.id
        return f
    end
    local function matches(f,name)
        if not f or not f.stopped or f.queue~=0 or not R37_AXES[name] then return false end
        for i=1,6 do
            if math.abs(f.joints[i]-R37_AXES[name][i])>tol then return false end
        end
        return true
    end
    function x.origin(t,db,sha,src,p,tool,w)
        if task or not permit(t) or db~=R36_TABLE_NAME or sha~=R36_TABLE_SHA or src~=R36_VM_SHA
            or p~="R37P001" or tool~=0 or w~=0 then return false end
        return matches(measure(nil),p) and current()
    end
    function x.wait(ms)
        if not current() then return false end
        local start=last
        if b.wait(ms)~=true or not current() or last-start<ms then return fail(906) end
        return true
    end
    function x.enqueue(key,t,route,index,edge,path)
        if not permit(t) or task or not key or #path==0 or path[#path].blend~=-1 then return fail(904) end
        if not r37_pinned(r36_order) or not route or route~=r36_order.route
            or not route[index] or route[index].edge~=edge then return fail(908) end
        local plan={}
        for i,m in ipairs(path) do
            local handle=b.resolve(m.point,R36_TABLE_SHA)
            if handle~=m.point or not R37_AXES[m.point] or (m.kind~="PTP" and m.kind~="Lin")
                or (R37_FIRST_ONLY and m.kind~="PTP") then return fail(904) end
            plan[i]={name=m.point,kind=m.kind,speed=m.speed,blend=m.blend}
        end
        if not permit(t) then return false end
        task={key=key,plan=plan,begin=last,fresh=last,started=false,count=0,stable=0,
            route=route,first=index==1,armed=false}
        return true
    end
    function x.arrival(key, sampledAt, di)
        local q=task
        if not q or q.key~=key or not permit(token) then return nil end
        if not r37_finite(sampledAt) or sampledAt<q.fresh or sampledAt>last
            or last-sampledAt>=2200 then fail(906); return nil end
        if not r37_pinned(r36_order) or r36_order.route~=q.route then fail(908); return nil end
        -- A prepared first segment is still local. Recheck CO102 and the
        -- pinned pair in the final fresh scan before any dispatch.
        if q.first and not q.started then
            local stopped=r36_order.stop_at~=nil
            if stopped or not r37_stock(di,r36_order.filter,r36_order.valve) then
                task=nil
                return {key=key,phase=stopped and "cancelled" or "noStock",completed=0}
            end
        end
        q.fresh=sampledAt
        q.armed=true
        -- A scan that began before the command returned cannot acknowledge
        -- its boundary. Only a complete, validated scan can clear it.
        if q.boundaryAt and sampledAt>q.boundaryAt then q.boundaryAt=nil end
        local pending={key=key,phase="pending",fault=false}
        if not q.finished then return pending end
        local f=measure(key)
        if not f or f.at<q.finished then return nil end
        if not f.stopped or f.queue~=0 then q.stable=0; return pending end
        local name=q.plan[#q.plan].name
        if q.count~=#q.plan or not matches(f,name) then return nil end
        q.stable=q.stable+1
        if q.stable<2 then return pending end
        task=nil
        return {key=key,phase="arrived",fault=false,completed=q.count,last=name,queue=0,
            stopped=true,atTarget=true,tableSha=R36_TABLE_SHA}
    end
    local function scanLoop()
        if aux or not current() then return fail(906) end
        aux=true
        while current() do
            local stamp=last
            polled=last
            local status,code=R37_SCAN(x)
            if not current() or code~=0 or not status then return fail(code~=0 and code or 906) end
            if R37_FIRST_ONLY and status=="ended" or not R37_FIRST_ONLY and
                (status.done>0 or status.stop) then
                if task then return fail(904) end
                -- Keep publishing the last result with a live heartbeat until
                -- the host has actually observed it. Never take a second Start.
                if not R37_FIRST_ONLY and (status.done>0 or r37_hold) then
                    local job=r37_hold
                    if not job or job~=r36_result then return fail(906) end
                    repeat
                        if not x.wait(50) then return fail(906) end
                        local nextScan,nextCode=R37_SCAN(x)
                        if nextCode~=0 then return fail(nextCode) end
                        if not current() or not nextScan or not nextScan.live
                            or nextScan.phase~="ended" or nextScan.done~=status.done or nextScan.locked
                            or nextScan.start or job~=r37_hold or job~=r36_result
                            or nextScan.stop~=job.stop
                            or nextScan.target~=(job.stop and 0 or job.target) then return fail(906) end
                        local ack=b.observed(session,0,job.target,nextScan.done,nextScan.heartbeat)
                        if not current() or type(ack)~="boolean" then return fail(906) end
                        status=nextScan
                        -- Receipt is not ProgramStop. During CO102 keep the
                        -- interpreter alive for the separate local confirmation.
                    until ack and not job.stop
                end
                result=status
                active=false
                return
            end
            if last-stamp>=2200 or not x.wait(50) then return fail(906) end
        end
    end
    local function ok(...)
        return select("#",...)==1 and (...)==1
    end
    local function authorized(q)
        if not q.armed or not r37_pinned(r36_order) or r36_order.route~=q.route then return fail(908) end
        if r36_fault or q~=task or not permit(token) or last-q.fresh>=2200 or not r36_edge
            or last<r36_edge or last-r36_edge>=2200 then return fail(906) end
        return true
    end
    local function dispatch(q,m)
        if not authorized(q) or q.plan[q.count+1]~=m then return nil end
        if m.name=="R37P002" and m.kind=="PTP" and m.speed==40 and m.blend==120 then
            return PTP(R37P002, 40, 120, 0)
        end
        if m.name=="R37P003" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P003, 40, -1, 0)
        end
        if m.name=="R37P004" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P004, 10, -1, 0, 0)
        end
        if m.name=="R37P005" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P005, 10, -1, 0, 0)
        end
        if m.name=="R37P003" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P003, 10, -1, 0, 0)
        end
        if m.name=="R37P006" and m.kind=="PTP" and m.speed==40 and m.blend==120 then
            return PTP(R37P006, 40, 120, 0)
        end
        if m.name=="R37P007" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P007, 40, -1, 0)
        end
        if m.name=="R37P008" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P008, 10, -1, 0, 0)
        end
        if m.name=="R37P009" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P009, 10, -1, 0, 0)
        end
        if m.name=="R37P010" and m.kind=="PTP" and m.speed==40 and m.blend==60 then
            return PTP(R37P010, 40, 60, 0)
        end
        if m.name=="R37P011" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P011, 40, -1, 0)
        end
        if m.name=="R37P012" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P012, 10, -1, 0, 0)
        end
        if m.name=="R37P106" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P106, 10, -1, 0, 0)
        end
        if m.name=="R37P107" and m.kind=="PTP" and m.speed==40 and m.blend==120 then
            return PTP(R37P107, 40, 120, 0)
        end
        if m.name=="R37P108" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P108, 40, -1, 0)
        end
        if m.name=="R37P058" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P058, 10, -1, 0, 0)
        end
        if m.name=="R37P059" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P059, 10, -1, 0, 0)
        end
        if m.name=="R37P060" and m.kind=="PTP" and m.speed==40 and m.blend==120 then
            return PTP(R37P060, 40, 120, 0)
        end
        if m.name=="R37P061" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P061, 40, -1, 0)
        end
        if m.name=="R37P062" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P062, 10, -1, 0, 0)
        end
        if m.name=="R37P063" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P063, 10, -1, 0, 0)
        end
        if m.name=="R37P064" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P064, 10, -1, 0, 0)
        end
        if m.name=="R37P065" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P065, 40, -1, 0)
        end
        if m.name=="R37P066" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P066, 10, -1, 0, 0)
        end
        if m.name=="R37P067" and m.kind=="PTP" and m.speed==20 and m.blend==-1 then
            return PTP(R37P067, 20, -1, 0)
        end
        if m.name=="R37P068" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P068, 10, -1, 0, 0)
        end
        if m.name=="R37P069" and m.kind=="PTP" and m.speed==40 and m.blend==120 then
            return PTP(R37P069, 40, 120, 0)
        end
        if m.name=="R37P070" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P070, 40, -1, 0)
        end
        if m.name=="R37P071" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P071, 10, -1, 0, 0)
        end
        if m.name=="R37P072" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P072, 10, -1, 0, 0)
        end
        if m.name=="R37P073" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P073, 10, -1, 0, 0)
        end
        if m.name=="R37P074" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P074, 40, -1, 0)
        end
        if m.name=="R37P075" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P075, 10, -1, 0, 0)
        end
        if m.name=="R37P076" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P076, 10, -1, 0, 0)
        end
        if m.name=="R37P077" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P077, 10, -1, 0, 0)
        end
        if m.name=="R37P078" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P078, 10, -1, 0, 0)
        end
        if m.name=="R37P079" and m.kind=="PTP" and m.speed==40 and m.blend==120 then
            return PTP(R37P079, 40, 120, 0)
        end
        if m.name=="R37P080" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P080, 40, -1, 0)
        end
        if m.name=="R37P081" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P081, 10, -1, 0, 0)
        end
        if m.name=="R37P082" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P082, 10, -1, 0, 0)
        end
        if m.name=="R37P083" and m.kind=="PTP" and m.speed==40 and m.blend==120 then
            return PTP(R37P083, 40, 120, 0)
        end
        if m.name=="R37P084" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P084, 40, -1, 0)
        end
        if m.name=="R37P085" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P085, 10, -1, 0, 0)
        end
        if m.name=="R37P086" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P086, 10, -1, 0, 0)
        end
        if m.name=="R37P087" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P087, 10, -1, 0, 0)
        end
        if m.name=="R37P104" and m.kind=="PTP" and m.speed==40 and m.blend==120 then
            return PTP(R37P104, 40, 120, 0)
        end
        if m.name=="R37P001" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P001, 40, -1, 0)
        end
        if m.name=="R37P089" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P089, 40, -1, 0)
        end
        if m.name=="R37P090" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P090, 10, -1, 0, 0)
        end
        if m.name=="R37P091" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P091, 10, -1, 0, 0)
        end
        if m.name=="R37P092" and m.kind=="PTP" and m.speed==40 and m.blend==120 then
            return PTP(R37P092, 40, 120, 0)
        end
        if m.name=="R37P093" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P093, 40, -1, 0)
        end
        if m.name=="R37P094" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P094, 10, -1, 0, 0)
        end
        if m.name=="R37P095" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P095, 10, -1, 0, 0)
        end
        if m.name=="R37P096" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P096, 10, -1, 0, 0)
        end
        if m.name=="R37P097" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P097, 40, -1, 0)
        end
        if m.name=="R37P067" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P067, 10, -1, 0, 0)
        end
        if m.name=="R37P066" and m.kind=="PTP" and m.speed==20 and m.blend==-1 then
            return PTP(R37P066, 20, -1, 0)
        end
        if m.name=="R37P098" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P098, 10, -1, 0, 0)
        end
        if m.name=="R37P099" and m.kind=="PTP" and m.speed==40 and m.blend==120 then
            return PTP(R37P099, 40, 120, 0)
        end
        if m.name=="R37P100" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P100, 40, -1, 0)
        end
        if m.name=="R37P101" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P101, 10, -1, 0, 0)
        end
        if m.name=="R37P102" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P102, 10, -1, 0, 0)
        end
        if m.name=="R37P103" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P103, 10, -1, 0, 0)
        end
        if m.name=="R37P105" and m.kind=="PTP" and m.speed==40 and m.blend==150 then
            return PTP(R37P105, 40, 150, 0)
        end
        if m.name=="R37P015" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P015, 40, -1, 0)
        end
        if m.name=="R37P016" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P016, 10, -1, 0, 0)
        end
        if m.name=="R37P017" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P017, 10, -1, 0, 0)
        end
        if m.name=="R37P015" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P015, 10, -1, 0, 0)
        end
        if m.name=="R37P018" and m.kind=="PTP" and m.speed==40 and m.blend==120 then
            return PTP(R37P018, 40, 120, 0)
        end
        if m.name=="R37P019" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P019, 40, -1, 0)
        end
        if m.name=="R37P020" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P020, 10, -1, 0, 0)
        end
        if m.name=="R37P021" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P021, 10, -1, 0, 0)
        end
        if m.name=="R37P022" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P022, 40, -1, 0)
        end
        if m.name=="R37P023" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P023, 10, -1, 0, 0)
        end
        if m.name=="R37P024" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P024, 10, -1, 0, 0)
        end
        if m.name=="R37P022" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P022, 10, -1, 0, 0)
        end
        if m.name=="R37P025" and m.kind=="PTP" and m.speed==40 and m.blend==120 then
            return PTP(R37P025, 40, 120, 0)
        end
        if m.name=="R37P026" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P026, 40, -1, 0)
        end
        if m.name=="R37P027" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P027, 10, -1, 0, 0)
        end
        if m.name=="R37P028" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P028, 10, -1, 0, 0)
        end
        if m.name=="R37P029" and m.kind=="PTP" and m.speed==40 and m.blend==120 then
            return PTP(R37P029, 40, 120, 0)
        end
        if m.name=="R37P030" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P030, 40, -1, 0)
        end
        if m.name=="R37P031" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P031, 10, -1, 0, 0)
        end
        if m.name=="R37P032" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P032, 10, -1, 0, 0)
        end
        if m.name=="R37P030" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P030, 10, -1, 0, 0)
        end
        if m.name=="R37P033" and m.kind=="PTP" and m.speed==40 and m.blend==120 then
            return PTP(R37P033, 40, 120, 0)
        end
        if m.name=="R37P034" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P034, 40, -1, 0)
        end
        if m.name=="R37P035" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P035, 10, -1, 0, 0)
        end
        if m.name=="R37P036" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P036, 10, -1, 0, 0)
        end
        if m.name=="R37P037" and m.kind=="PTP" and m.speed==40 and m.blend==60 then
            return PTP(R37P037, 40, 60, 0)
        end
        if m.name=="R37P038" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P038, 40, -1, 0)
        end
        if m.name=="R37P039" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P039, 10, -1, 0, 0)
        end
        if m.name=="R37P040" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P040, 10, -1, 0, 0)
        end
        if m.name=="R37P109" and m.kind=="PTP" and m.speed==40 and m.blend==120 then
            return PTP(R37P109, 40, 120, 0)
        end
        if m.name=="R37P110" and m.kind=="PTP" and m.speed==40 and m.blend==150 then
            return PTP(R37P110, 40, 150, 0)
        end
        if m.name=="R37P041" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P041, 40, -1, 0)
        end
        if m.name=="R37P042" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P042, 10, -1, 0, 0)
        end
        if m.name=="R37P043" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P043, 10, -1, 0, 0)
        end
        if m.name=="R37P041" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P041, 10, -1, 0, 0)
        end
        if m.name=="R37P044" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P044, 40, -1, 0)
        end
        if m.name=="R37P045" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P045, 10, -1, 0, 0)
        end
        if m.name=="R37P046" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P046, 10, -1, 0, 0)
        end
        if m.name=="R37P047" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P047, 40, -1, 0)
        end
        if m.name=="R37P048" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P048, 10, -1, 0, 0)
        end
        if m.name=="R37P049" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P049, 10, -1, 0, 0)
        end
        if m.name=="R37P047" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P047, 10, -1, 0, 0)
        end
        if m.name=="R37P050" and m.kind=="PTP" and m.speed==40 and m.blend==120 then
            return PTP(R37P050, 40, 120, 0)
        end
        if m.name=="R37P051" and m.kind=="PTP" and m.speed==40 and m.blend==-1 then
            return PTP(R37P051, 40, -1, 0)
        end
        if m.name=="R37P052" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P052, 10, -1, 0, 0)
        end
        if m.name=="R37P053" and m.kind=="Lin" and m.speed==10 and m.blend==-1 then
            return Lin(R37P053, 10, -1, 0, 0)
        end
        if m.name=="R37P054" and m.kind=="PTP" and m.speed==40 and m.blend==120 then
            return PTP(R37P054, 40, 120, 0)
        end
    end
    local function execute(q)
        q.started=true
        for _,m in ipairs(q.plan) do
            if not authorized(q) then return end
            local good=ok(dispatch(q,m))
            if not good or not authorized(q) then return fail(904) end
            q.count=q.count+1
            -- Service the status loop between unblended commands in one
            -- step. Do not pause a via chain or add a second Modbus writer.
            -- This checkpoint only proves communication, never arrival.
            if m.blend==-1 and q.count<#q.plan then
                local boundary=last
                q.boundaryAt=boundary
                while q.boundaryAt do
                    local before=last
                    if b.pause()~=true or not authorized(q) or last<=before
                        or last-boundary>=2200 then return fail(906) end
                end
            end
        end
        q.finished=last
    end
    local begin=last
    -- The documented auxiliary primitive may return no values. A successful
    -- return is not a handshake. Wait for the auxiliary function itself.
    NewAuxThread(scanLoop,{})
    while active and current() do
        if not aux and last-begin>=2200 then fail(906); break end
        if task and task.armed and not task.started then execute(task) end
        if active then
            local t=clock()
            if b.pause()~=true or (active and (not current() or last<=t)) then fail(906); break end
        end
    end
    return result,problem
end

return r37_serve

end
local function module1()
-- Partial controller binding for the original, unmodified R37_AUTO module.
-- No service construction or device operation at module load.
-- provider is a project interface, NOT an assumed FAIRINO global.
local PROGRAM="R37_AUTO.lua"
local SOURCE="e12daeea2577d89a2a3d047b43a1b1b3c998ecffeb44a5e855473c0ed171998a"
local TABLE="point_table_R37_ALL_VM.db"
local TABLE_SHA="0156c359e59e7a2712836b0cf8cc3c0c1052256dc869b627d3b5ae75de981016"
local DESIGN_LUA="149f32f60d1b74512babba684d719e9a146ca8307fdcdcaca0d8b271a2104380"
local used=false

local function finite(v)
    return type(v)=="number" and v>=0 and v<math.huge
end
local function one(...)
    if select("#",...)==1 then return (...) end
end
local function abi(v)
    return v=="true" or v=="void" or v=="detect"
end
local function waited(...)
    return select("#",...)==0 or (select("#",...)==1 and ((...)==nil or (...)==1))
end

local function enter(serve,provider)
    if used then return nil,909 end
    used=true
    if type(serve)~="function" or type(provider)~="table" then return nil,904 end
    local h=provider
    local session=h.session
    if not session or h.program~=PROGRAM or h.programSha~=SOURCE
        or h.tableName~=TABLE or h.tableSha~=TABLE_SHA
        or not (abi(h.AO) or h.AO=="one") or not (abi(h.DO) or h.DO=="one") or not abi(h.M)
        or h.motionResult~="one-number" then return nil,904 end
    -- A simulator may supply a separate timed wait for the scanning thread.
    -- The measured monotonic interval is compulsory for both threads.
    local scanWait,mainPause=h.scanWait,h.mainPause
    -- SimMachine 3.9.5 expands the point commands before execution.
    -- The script still issues only the bound literal PTP and Lin paths.
    local api=h.motionApi
    local points=(api==nil and type(PTP)=="function" and type(Lin)=="function") or
        (api=="FR-3.9.5" and type(MoveJ)=="function" and type(MoveL)=="function")
    if (scanWait~=nil and type(scanWait)~="function") or
        (mainPause~=nil and type(mainPause)~="function") then return nil,904 end
    local readClock,current,permit,frame,resolve,observed=
        h.clock,h.current,h.permit,h.frame,h.resolve,h.observed
    if type(readClock)~="function" or type(current)~="function" or type(permit)~="function"
        or type(frame)~="function" or type(resolve)~="function" or type(observed)~="function"
        or type(WaitMs)~="function" or type(NewAuxThread)~="function"
        or type(GetActualTCPNum)~="function" or type(GetActualWObjNum)~="function"
        or type(GetActualJointPosDegree)~="function"
        or not points
        or type(ModbusMasterReadDI)~="function" or type(ModbusMasterReadDO)~="function"
        or type(ModbusMasterWriteDO)~="function"
        or type(ModbusSlaveReadAI)~="function" or type(ModbusSlaveReadDI)~="function"
        or type(ModbusSlaveReadAO)~="function" or type(ModbusSlaveReadDO)~="function"
        or type(ModbusSlaveWriteAO)~="function" or type(ModbusSlaveWriteDO)~="function" then
        return nil,904
    end
    local b={session=session,program=PROGRAM,AO=h.AO,DO=h.DO,M=h.M,
        motionResult=h.motionResult,segmentTimeoutMs=h.segmentTimeoutMs,
        maxFrameAgeMs=h.maxFrameAgeMs,toleranceDeg=h.toleranceDeg}
    local closed,last,token,clockFault=false,nil,nil,false
    local function close()
        closed=true
        return false
    end
    local function identity()
        return not closed and h.session==session and h.program==PROGRAM and h.programSha==SOURCE
            and h.tableName==TABLE and h.tableSha==TABLE_SHA and h.AO==b.AO and h.DO==b.DO
            and h.motionApi==api and h.scanWait==scanWait and h.mainPause==mainPause and h.M==b.M and h.motionResult==b.motionResult
            and h.segmentTimeoutMs==b.segmentTimeoutMs and h.maxFrameAgeMs==b.maxFrameAgeMs
            and h.toleranceDeg==b.toleranceDeg and h.clock==readClock and h.current==current
            and h.permit==permit and h.frame==frame and h.resolve==resolve and h.observed==observed
    end
    function b.clock()
        if not identity() then close(); return -1 end
        local now=one(readClock())
        if not finite(now) or (last and (now<last or now-last>=2200)) then
            clockFault=true
            close()
            return -1
        end
        last=now
        return now
    end
    local function present()
        if not identity() or one(current(session,PROGRAM,TABLE,TABLE_SHA,DESIGN_LUA,SOURCE))~=true
            or b.clock()<0 then return close() end
        return true
    end
    function b.current(owner,program,db,sha,src)
        if owner~=session or program~=PROGRAM or db~=TABLE or sha~=TABLE_SHA or src~=DESIGN_LUA then
            return close()
        end
        return present()
    end
    local function sleep(ms,pace)
        if not finite(ms) or ms<1 or ms%1~=0 or ms>=2200 or not present() then return close() end
        local before=last
        if not waited(pace(ms)) or not present() or last-before<ms or last-before>=2200 then
            return close()
        end
        return true
    end
    function b.wait(ms) return sleep(ms,scanWait or WaitMs) end
    function b.pause() return sleep(10,mainPause or WaitMs) end
    function b.permit(t)
        if not t or (token and t~=token) or not present()
            or one(permit(t,session))~=true or not present() then return close() end
        token=t
        return true
    end
    function b.resolve(name,sha)
        if sha~=TABLE_SHA or not token or not present()
            or one(resolve(name,sha,session))~=name or not present() then return close() end
        return name
    end
    function b.frame(key)
        if not token or not present() then return close() end
        local f=one(frame(key,session))
        -- Keep the actual acquisition time, sequence, stop state, queue,
        -- fault and measured joints. The service validates them independently.
        if not present() or type(f)~="table" or f.key~=key or f.session~=session
            or f.tableSha~=TABLE_SHA or f.tool~=0 or f.work~=0 or f.fault~=false
            or not finite(f.at) or f.at>last or last-f.at>=b.maxFrameAgeMs
            or one(GetActualTCPNum(1))~=f.tool or one(GetActualWObjNum(1))~=f.work
            or not present() or last-f.at>=b.maxFrameAgeMs then return close() end
        return f
    end
    function b.observed(owner,slot,target,done,beat)
        if owner~=session or slot~=0 or not present() then close(); return nil end
        local ok=one(observed(session,0,target,done,beat))
        if type(ok)~="boolean" or not present() then close(); return nil end
        return ok
    end
    if not present() then return nil,clockFault and 906 or 990 end
    local result,code=serve(b)
    close()
    -- The service can first see a rejected current() when the monotonic
    -- sample has already failed. Preserve the original timing diagnosis.
    if clockFault then return nil,906 end
    return result,code
end

return enter

end
local function module2()
-- Module only. exchange is injected by an independently bound host. No API name,
-- network address, native time source, role or controller evidence is assumed.
local function connect(exchange,read,confirmTick)
    if not type or type(ModbusSlaveReadAI)~="function" or type(exchange)~="function" or type(select)~="function" or type(ipairs)~="function"
        or type(math)~="table" or type(math.huge)~="number" or type(math.abs)~="function"
        or type(math.ceil)~="function" or type(math.floor)~="function" or type(math.min)~="function" then return nil end
    local sid,revision,serial,last,closed=nil,nil,0,nil,false
    local function single(...)
        if select("#",...)==1 then return (...) end
    end
    local function abort()
        closed=true
        return nil
    end
    local previous,changedAt,busy
    local function localMs()
        if closed then return nil end
        local t=read()
        if t==nil then return abort() end
        return t
    end
    -- Each poll owns its start, previous sample and bounded no-progress
    -- count. The other task cannot update these variables, even during I/O.
    local function poll(start,ms,lock)
        local prev,stale=start,0
        while not closed do
            local t=localMs()
            if not t or t<prev or t-start>=2200 then return abort() end
            if lock and not busy then return t end
            if not lock and t-start>=ms then return t end
            if t==prev then
                stale=stale+1
                if stale>=262144 then return abort() end
            else
                prev,stale=t,0
            end
        end
    end
    local function rpc(op,q)
        if closed then return nil end
        local start=localMs()
        if not start then return abort() end
        local acquired=start
        if busy then acquired=poll(start,0,true) end
        if not acquired or closed or busy then return abort() end
        busy=true
        local before,raw=read()
        if not before or before<acquired or before-start>=2200 or
            (previous and (raw<previous or (raw-previous)*4>=2200)) then return abort() end
        serial=serial+1
        local id=serial
        q=q or {}
        q.op,q.id,q.session,q.revision,q.tick=op,id,sid,revision,raw
        local r=single(exchange(q))
        if closed or type(r)~="table" or r.op~=op or r.id~=id
            or type(r.session)~="string" or #r.session<1 or #r.session>128
            or type(r.revision)~="number" or r.revision<0 or r.revision%1~=0
            or (sid and (r.session~=sid or r.revision~=revision))
            or type(r.at)~="number" or not (r.at>=0 and r.at<math.huge)
            or (last and (r.at<last or r.at-last>=2200)) then return abort() end
        local t=localMs()
        if not t or t<before or t-start>=2200 then return abort() end
        if not confirmTick(raw) then return abort() end
        if previous~=raw then previous=raw;changedAt=r.at end
        if r.at-changedAt>=2200 then return abort() end
        sid,revision,last=r.session,r.revision,r.at
        busy=false
        return r
    end
    local r=rpc("open")
    if not r or r.motionApi~="FR-3.9.5" then return abort() end
    local h={session=sid,program=r.program,programSha=r.programSha,
        tableName=r.tableName,tableSha=r.tableSha,segmentTimeoutMs=r.segmentTimeoutMs,
        maxFrameAgeMs=r.maxFrameAgeMs,toleranceDeg=r.toleranceDeg,AO=r.AO,DO=r.DO,M=r.M,
        motionApi=r.motionApi,motionResult=r.motionResult}
    local design=r.designSha
    local token,previousKey
    local segment=0
    h.clock=localMs
    -- R37_ENTRY verifies the remote owner before and after each wait.
    -- No blocking WaitMs, socket request, or estimated time in this loop.
    local function pace(ms)
        if type(ms)~="number" or ms<1 or ms>=2200 or ms%1~=0 then abort();return false end
        local begin=localMs()
        if not begin or not poll(begin,ms,false) then return false end
        return 1
    end
    h.scanWait=pace
    h.mainPause=pace
    function h.current(s,p,db,sha,src,file)
        -- R37_ENTRY calls h.clock immediately after this check. Every rpc
        -- independently revalidates the owner's live evidence on the host.
        return not closed and s==sid and p==h.program and db==h.tableName
            and sha==h.tableSha and file==h.programSha and src==design and rpc("current")~=nil
    end
    function h.permit(t,s)
        if s~=sid or type(t)~="table" or (token and t~=token) then return abort() end
        local a=rpc("permit")
        if not a or a.permitted~=true then return abort() end
        token=t
        return true
    end
    function h.resolve(name,sha,s)
        if s~=sid or not token or sha~=h.tableSha then return abort() end
        local a=rpc("point",{name=name})
        if not a or a.name~=name then return abort() end
        return a.name
    end
    function h.frame(key,s)
        if s~=sid or not token
            or (key~=nil and type(key)~="table") then return abort() end
        if key~=previousKey then segment=segment+1;previousKey=key end
        local origin=key==nil
        local began=localMs()
        if not began then return abort() end
        local a=rpc("frame",{segment=segment,origin=origin})
        local ended=localMs()
        if not a or a.segment~=segment or a.origin~=origin or not ended
            or type(a.sampledAt)~="number" or not (a.sampledAt>=0 and a.sampledAt<=a.at)
            or a.at-a.sampledAt>=h.maxFrameAgeMs or ended<began or ended-began>=h.maxFrameAgeMs then return abort() end
        -- The local key is an opaque Lua table; only its monotonically bound
        -- segment crosses the transport. Never accept a cached input frame.
        return {key=key,session=a.session,tableSha=a.tableSha,id=a.frameId,at=began,hostAt=a.sampledAt,
            tool=a.tool,work=a.work,fault=a.fault,stopped=a.stopped,queue=a.queue,joints=a.joints}
    end
    function h.observed(s,slot,target,done,beat)
        if s~=sid or slot~=0 then return abort() end
        local a=rpc("receipt",{slot=slot,target=target,done=done,beat=beat})
        if not a or type(a.observed)~="boolean" then return abort() end
        return a.observed
    end
    local function finish()
        if closed then return false end
        local a=rpc("close")
        closed=true
        return a~=nil and a.closed==true
    end
    return h,finish
end
return connect

end
local function module3()
-- HR103 carries the low word. Only a matching socket reply can advance
-- the full-width reference. A stale, reversed or distant tick expires.
-- Both tasks can read. Only the serialized exchange confirms a tick.
local function timer(initial)
    local period,anchor=30000,initial
    if type(anchor)~="number" or anchor<1 or anchor>=period or anchor%1~=0 then return nil end
    local function scalar(...)
        if select("#",...)==1 then return (...) end
    end
    local function read()
        local tick=scalar(ModbusSlaveReadAI(AI3,1))
        if type(tick)~="number" or tick<0 or tick>=period or tick%1~=0 then return nil end
        local base=anchor
        local delta=(math.floor(tick)-base%period)%period
        if delta*4>=2200 then return nil end
        local full=base+delta
        return full*4,full
    end
    local function confirmTick(full)
        if type(full)~="number" or full%1~=0 or full<anchor or (full-anchor)*4>=2200 then return false end
        anchor=full
        return true
    end
    return read,confirmTick
end
return timer

end
local function module4()
-- Existing, separately verified, connected text socket only. No connection
-- setup, retry, owner or rights. One request awaiting one matching reply.
local function wire(socketId,timeout,begin)
    if not type or type(SocketSend)~="function" or type(SocketReceive)~="function"
        or type(socketId)~="number" or socketId<0 or socketId%1~=0
        or type(timeout)~="number" or timeout<1 or timeout>=2200 or timeout%1~=0
        or type(select)~="function" or type(tonumber)~="function"
        or type(string)~="table" or type(string.gmatch)~="function"
        or type(string.find)~="function" or type(string.sub)~="function" then return nil end
    local send,receive=SocketSend,SocketReceive
    local code={open="O",current="C",permit="P",point="N",frame="F",receipt="R",close="X"}
    local function sent(...) return select("#",...)==1 and (...)==0 end
    local function part(...)
        if select("#",...)~=2 then return nil end
        local time,s=...
        if type(time)=="number" and time>=0 and time<math.huge and type(s)=="string" and #s>0 then return s end
    end
    local function flag(x)
        if x=="1" then return true end
        if x=="0" then return false end
    end
    local function exchange(q)
        if SocketSend~=send or SocketReceive~=receive then return nil end
        local k=code[q.op]
        local line=k.."|"..q.id.."|"..(q.session or "-").."|"..(q.revision or 0).."|"..q.tick
        if k=="O" then
            if q.id~=1 or q.tick<begin.word then return nil end
            line=line.."|Q4|"..begin.key
        end
        if k=="N" then line=line.."|"..q.name end
        if k=="F" then line=line.."|"..q.segment.."|"..(q.origin and "1" or "0") end
        if k=="R" then
            if q.slot~=0 then return nil end
            line=line.."|"..q.target.."|"..q.done.."|"..q.beat
        end
        if #line>192 or not sent(SocketSend(socketId,line.."\n",1)) then return nil end
        -- A partial, extra, malformed or timed out response invalidates the session.
        local s=part(SocketReceive(socketId,timeout,0))
        if not s or #s>512 or string.sub(s,-1)~="\n" then return nil end
        s=string.sub(s,1,-2)
        if string.find(s,"[^%w_.|%+%-]") or string.find(s,"||",1,true)
            or string.sub(s,1,1)=="|" or string.sub(s,-1)=="|" then return nil end
        local t={}
        for field in string.gmatch(s,"[^|]+") do t[#t+1]=field end
        local n=({O=18,C=5,P=6,N=6,F=21,R=6,X=6})[k]
        if #t~=n or t[1]~=k or tonumber(t[2])~=q.id then return nil end
        local r={op=q.op,id=q.id,session=t[3],revision=tonumber(t[4]),at=tonumber(t[5])}
        if k=="O" then
            if r.session~=begin.sid or r.revision~=begin.rev or t[16]~="AI3" or t[17]~="Q4" or t[18]~="FR-3.9.5" then return nil end
            r.motionApi=t[18]
            r.program="R37_AUTO.lua"
            r.tableName="point_table_R37_ALL_VM.db"
            r.programSha=t[6];r.tableSha=t[7];r.designSha=t[8]
            r.AO=t[9];r.DO=t[10];r.M=t[11];r.motionResult=t[12]
            r.segmentTimeoutMs=tonumber(t[13]);r.maxFrameAgeMs=tonumber(t[14]);r.toleranceDeg=tonumber(t[15])
        elseif k=="P" then r.permitted=flag(t[6])
        elseif k=="N" then r.name=t[6]
        elseif k=="R" then r.observed=flag(t[6])
        elseif k=="X" then r.closed=flag(t[6])
        elseif k=="F" then
            r.tableSha=t[21];r.segment=tonumber(t[6]);r.origin=flag(t[7]);r.frameId=tonumber(t[8]);r.sampledAt=tonumber(t[9])
            r.tool=tonumber(t[10]);r.work=tonumber(t[11]);r.fault=flag(t[12]);r.stopped=flag(t[13])
            r.queue=tonumber(t[14]);r.joints={}
            for i=1,6 do r.joints[i]=tonumber(t[i+14]) end
        end
        return r
    end
    return exchange
end
return wire

end
local consumed=false
local function run(socketId,timeout,begin)
    if consumed then return nil,909 end
    consumed=true
    local exchange=module4()(socketId,timeout,begin)
    if not exchange then return nil,904 end
    local h,close=module2()(exchange,module3()(begin.word))
    if not h then return nil,904 end
    local result,code=module1()(module0(),h)
    local ended=close()
    if not ended and code==0 then return nil,990 end
    return result,code
end
-- Normal program entry, one configured ASCII client, one attempt.
-- Receiving a greeting confers no authority over the arm or process.
local function invitation(id,timeout)
    if not type or type(SocketReceive)~="function" or type(SocketSend)~="function"
        or type(string)~="table" or type(string.match)~="function" or type(select)~="function"
        or type(tonumber)~="function" or type(math)~="table" or type(math.huge)~="number" then return nil end
    local function decode(...)
        if select("#",...)~=2 then return nil end
        local t,line=...
        if type(t)~="number" or not(t>=0 and t<math.huge)
            or type(line)~="string" or #line>128 then return nil end
        local key,sid,rev,word=string.match(line,"^B|([0-9a-f]+)|([a-zA-Z0-9_.%-]+)|([0-9]+)|([0-9]+)|Q4|AI3\n$")
        if not key or #key~=32 or #sid>48 or sid=="-" or #rev>10 or #word>5
            or (#rev>1 and string.match(rev,"^0")) or string.match(word,"^0")
            or tonumber(rev)>2147483647 or tonumber(word)>=30000 then return nil end
        return {key=key,sid=sid,rev=tonumber(rev),word=tonumber(word)}
    end
    return decode(SocketReceive(id,timeout,0))
end

local function connected(id,timeout)
    local begin=invitation(id,timeout)
    if not begin then return 904 end
    local result,code=run(id,timeout,begin)
    if type(code)~="number" then return 990 end
    if code~=0 then return code end
    if type(result)~="table" or result.phase~="ended" or result.complete~=true
        or result.live~=true or result.published~=true or result.stop or result.locked then return 990 end
    return 0
end
local function main()
    if not type or type(select)~="function" or type(SocketReceive)~="function"
        or type(SocketSend)~="function" then return 904 end
    -- WebApp generator and manual spell the pair differently. Resolve
    -- a complete pair once. Never try another name after a failed open.
    local open,close=OpenSocketConnect,CloseSocketConnect
    if open==nil and close==nil then open,close=OpenSockeConnect,CloseSockeConnect end
    if type(open)~="function" or type(close)~="function" then return 904 end
    local function success(...)
        return select("#",...)==1 and (...)==0
    end
    local id,timeout=0,1800
    if not success(open(id)) then return 904 end
    local code=connected(id,timeout)
    if not success(close(id)) then return 990 end
    return code
end
return main()
