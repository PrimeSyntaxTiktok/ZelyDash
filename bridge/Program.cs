// ZelyDash - Telemetry bridge
// Lit la mémoire partagée "Local\SCSTelemetry" exposée par le plugin scs-telemetry.dll
// (RenCloud / truckermudgeon scs-sdk-plugin, révision 12) et écrit une trame JSON par ligne sur stdout.
// Layout : scs-telemetry/inc/scs-telemetry-common.hpp (taille 21600 octets, 14 zones).

using System.Buffers.Binary;
using System.Runtime.InteropServices;
using System.IO.MemoryMappedFiles;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace TelemetryBridge;

sealed class Reader
{
    readonly byte[] b;
    public int P;
    public Reader(byte[] buf) { b = buf; }
    public Reader At(int offset) { P = offset; return this; }
    public bool Bool() => b[P++] != 0;
    public uint U32() { var v = BinaryPrimitives.ReadUInt32LittleEndian(b.AsSpan(P)); P += 4; return v; }
    public int I32() { var v = BinaryPrimitives.ReadInt32LittleEndian(b.AsSpan(P)); P += 4; return v; }
    public ulong U64() { var v = BinaryPrimitives.ReadUInt64LittleEndian(b.AsSpan(P)); P += 8; return v; }
    public long I64() { var v = BinaryPrimitives.ReadInt64LittleEndian(b.AsSpan(P)); P += 8; return v; }
    public float F32() { var v = BinaryPrimitives.ReadSingleLittleEndian(b.AsSpan(P)); P += 4; return v; }
    public double F64() { var v = BinaryPrimitives.ReadDoubleLittleEndian(b.AsSpan(P)); P += 8; return v; }
    public string Str(int size)
    {
        var span = b.AsSpan(P, size);
        int end = span.IndexOf((byte)0);
        if (end < 0) end = size;
        P += size;
        return Encoding.UTF8.GetString(span[..end]);
    }
    public bool[] Bools(int n) { var a = new bool[n]; for (int i = 0; i < n; i++) a[i] = Bool(); return a; }
    public uint[] U32s(int n) { var a = new uint[n]; for (int i = 0; i < n; i++) a[i] = U32(); return a; }
    public int[] I32s(int n) { var a = new int[n]; for (int i = 0; i < n; i++) a[i] = I32(); return a; }
    public float[] F32s(int n) { var a = new float[n]; for (int i = 0; i < n; i++) a[i] = F32(); return a; }
}

static class J
{
    public static JsonNode N(float f, int digits = 4) => JsonValue.Create(float.IsFinite(f) ? Math.Round(f, digits) : 0.0)!;
    public static JsonNode N(double d, int digits = 4) => JsonValue.Create(double.IsFinite(d) ? Math.Round(d, digits) : 0.0)!;
    public static JsonArray V3(float x, float y, float z) => new() { N(x), N(y), N(z) };
    public static JsonArray Arr(IEnumerable<float> v, int n, int digits = 4) { var a = new JsonArray(); foreach (var x in v.Take(n)) a.Add(N(x, digits)); return a; }
    public static JsonArray Arr(IEnumerable<uint> v, int n) { var a = new JsonArray(); foreach (var x in v.Take(n)) a.Add(x); return a; }
    public static JsonArray Arr(IEnumerable<int> v, int n) { var a = new JsonArray(); foreach (var x in v.Take(n)) a.Add(x); return a; }
    public static JsonArray Arr(IEnumerable<bool> v, int n) { var a = new JsonArray(); foreach (var x in v.Take(n)) a.Add(x); return a; }
    public static JsonArray Arr(IEnumerable<string> v) { var a = new JsonArray(); foreach (var x in v) a.Add(x); return a; }
}

// Fenêtre au premier plan : sert à n'afficher les overlays que dans le jeu ou dans ZelyDash.
static class Foreground
{
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageNameW(IntPtr h, uint flags, StringBuilder name, ref uint size);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

    static string ExeOf(uint pid)
    {
        var h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if (h == IntPtr.Zero) return "";
        try
        {
            var sb = new StringBuilder(1024); uint size = (uint)sb.Capacity;
            return QueryFullProcessImageNameW(h, 0, sb, ref size) ? Path.GetFileName(sb.ToString()).ToLowerInvariant() : "";
        }
        finally { CloseHandle(h); }
    }

    // Écrit {"t":"fg","pid":…,"exe":"…"} à chaque changement (et toutes les 5 s), jusqu'à la fermeture de stdin.
    public static int Run(StreamWriter stdout)
    {
        uint lastPid = uint.MaxValue; IntPtr lastHwnd = IntPtr.Zero; var lastEmit = DateTime.MinValue;
        while (true)
        {
            var hwnd = GetForegroundWindow();
            uint pid = 0;
            if (hwnd != IntPtr.Zero) GetWindowThreadProcessId(hwnd, out pid);
            if (pid != lastPid || hwnd != lastHwnd || (DateTime.UtcNow - lastEmit).TotalSeconds >= 5)
            {
                var exe = pid != 0 ? ExeOf(pid) : "";
                stdout.WriteLine("{\"t\":\"fg\",\"pid\":" + pid + ",\"exe\":\"" + exe.Replace("\\", "").Replace("\"", "") + "\"}");
                stdout.Flush();
                lastPid = pid; lastHwnd = hwnd; lastEmit = DateTime.UtcNow;
            }
            Thread.Sleep(200);
        }
    }
}

static class Program
{
    const string MapName = @"Local\SCSTelemetry";
    const int MapSize = 21600;
    const int WheelMax = 16;

    static readonly JsonSerializerOptions JsonOpts = new() { WriteIndented = false };

    static int Main(string[] args)
    {
        int hz = 60;
        for (int i = 0; i < args.Length - 1; i++)
            if (args[i] == "--hz" && int.TryParse(args[i + 1], out var h)) hz = Math.Clamp(h, 1, 120);
        int interval = 1000 / hz;

        var stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = false, NewLine = "\n" };
        var buf = new byte[MapSize];
        MemoryMappedFile? mmf = null;
        MemoryMappedViewAccessor? view = null;
        ulong lastTime = ulong.MaxValue;
        bool lastPaused = false, lastActive = false;
        var lastEmit = DateTime.MinValue;
        var lastStatus = DateTime.MinValue;

        // Arrêt propre quand le processus parent ferme stdin
        _ = Task.Run(() => { try { Console.OpenStandardInput().CopyTo(Stream.Null); } catch { } Environment.Exit(0); });
        if (args.Contains("--foreground")) return Foreground.Run(stdout);

        while (true)
        {
            try
            {
                if (view == null)
                {
                    try
                    {
                        mmf = MemoryMappedFile.OpenExisting(MapName, MemoryMappedFileRights.Read);
                        view = mmf.CreateViewAccessor(0, MapSize, MemoryMappedFileAccess.Read);
                    }
                    catch
                    {
                        view = null; mmf?.Dispose(); mmf = null;
                        if ((DateTime.UtcNow - lastStatus).TotalMilliseconds > 1000)
                        {
                            stdout.WriteLine("{\"t\":\"status\",\"connected\":false}");
                            stdout.Flush();
                            lastStatus = DateTime.UtcNow;
                        }
                        Thread.Sleep(1000);
                        continue;
                    }
                }

                view.ReadArray(0, buf, 0, MapSize);
                var r = new Reader(buf);
                bool active = buf[0] != 0;
                bool paused = buf[4] != 0;
                ulong time = BinaryPrimitives.ReadUInt64LittleEndian(buf.AsSpan(8));

                var now = DateTime.UtcNow;
                bool changed = time != lastTime || paused != lastPaused || active != lastActive;
                if (changed || (now - lastEmit).TotalMilliseconds > 1000)
                {
                    var frame = Parse(r);
                    stdout.WriteLine(frame.ToJsonString());
                    stdout.Flush();
                    lastEmit = now;
                    lastTime = time; lastPaused = paused; lastActive = active;
                }
            }
            catch (Exception ex)
            {
                try
                {
                    stdout.WriteLine(new JsonObject { ["t"] = "error", ["message"] = ex.Message }.ToJsonString());
                    stdout.Flush();
                }
                catch { return 0; }
                view?.Dispose(); mmf?.Dispose(); view = null; mmf = null;
                Thread.Sleep(1000);
            }
            Thread.Sleep(interval);
        }
    }

    static JsonObject Parse(Reader r)
    {
        // ---------- Zone 1 (0) ----------
        r.At(0);
        bool sdkActive = r.Bool(); r.P += 3;
        bool paused = r.Bool(); r.P += 3;
        ulong time = r.U64(), simTime = r.U64(), renderTime = r.U64();
        long mpOffset = r.I64();

        // ---------- Zone 2 (40) unsigned int ----------
        r.At(40);
        uint pluginRev = r.U32(), verMaj = r.U32(), verMin = r.U32(), game = r.U32(), telMaj = r.U32(), telMin = r.U32();
        uint timeAbs = r.U32();
        uint gears = r.U32(), gearsRev = r.U32(), retarderSteps = r.U32(), truckWheelCount = r.U32(), selectorCount = r.U32(),
             timeAbsDelivery = r.U32(), maxTrailerCount = r.U32(), unitCount = r.U32(), plannedKm = r.U32();
        uint shifterSlot = r.U32(), retarderBrake = r.U32(), auxFront = r.U32(), auxRoof = r.U32();
        uint[] wheelSubstance = r.U32s(16), hsPosition = r.U32s(32), hsBitmask = r.U32s(32);
        uint delDeliveryTime = r.U32(), jobStartingTime = r.U32(), jobFinishedTime = r.U32();

        // ---------- Zone 3 (500) int ----------
        r.At(500);
        int restStop = r.I32(), gear = r.I32(), gearDash = r.I32();
        int[] hsResulting = r.I32s(32);
        int delXp = r.I32();

        // ---------- Zone 4 (700) float ----------
        r.At(700);
        float scale = r.F32();
        float fuelCap = r.F32(), fuelWarnF = r.F32(), adblueCap = r.F32(), adblueWarnF = r.F32(), airWarnV = r.F32(), airEmergV = r.F32(),
              oilPressWarnV = r.F32(), waterTempWarnV = r.F32(), battWarnV = r.F32(), rpmMax = r.F32(), gearDiff = r.F32(), cargoMass = r.F32();
        float[] wheelRadius = r.F32s(16), ratiosFwd = r.F32s(24), ratiosRev = r.F32s(8);
        float unitMass = r.F32();
        float speed = r.F32(), rpm = r.F32(), uSteer = r.F32(), uThrottle = r.F32(), uBrake = r.F32(), uClutch = r.F32(),
              gSteer = r.F32(), gThrottle = r.F32(), gBrake = r.F32(), gClutch = r.F32(), cruiseSpeed = r.F32(), airPressure = r.F32(),
              brakeTemp = r.F32(), fuel = r.F32(), fuelAvg = r.F32(), fuelRange = r.F32(), adblue = r.F32(), oilPressure = r.F32(),
              oilTemp = r.F32(), waterTemp = r.F32(), battery = r.F32(), lightsDash = r.F32(), wEngine = r.F32(), wTrans = r.F32(),
              wCabin = r.F32(), wChassis = r.F32(), wWheels = r.F32(), odometer = r.F32(), routeDist = r.F32(), routeTime = r.F32(),
              speedLimit = r.F32();
        float[] wSusp = r.F32s(16), wVel = r.F32s(16), wSteer = r.F32s(16), wRot = r.F32s(16), wLift = r.F32s(16), wLiftOff = r.F32s(16);
        float delCargoDamage = r.F32(), delDistanceKm = r.F32(), refuelAmount = r.F32();
        float jobCargoDamage = r.F32();

        // ---------- Zone 5 (1500) bool ----------
        r.At(1500);
        bool[] wSteerable = r.Bools(16), wSimulated = r.Bools(16), wPowered = r.Bools(16), wLiftable = r.Bools(16);
        bool cargoLoaded = r.Bool(), specialJob = r.Bool();
        bool parkBrake = r.Bool(), motorBrake = r.Bool(), airWarn = r.Bool(), airEmerg = r.Bool(), fuelWarn = r.Bool(), adblueWarn = r.Bool(),
             oilWarn = r.Bool(), waterWarn = r.Bool(), battWarn = r.Bool(), electric = r.Bool(), engine = r.Bool(), wipers = r.Bool(),
             blinkLA = r.Bool(), blinkRA = r.Bool(), blinkLOn = r.Bool(), blinkROn = r.Bool(), lParking = r.Bool(), lLow = r.Bool(),
             lHigh = r.Bool(), lBeacon = r.Bool(), lBrake = r.Bool(), lReverse = r.Bool(), lHazard = r.Bool(), cruise = r.Bool();
        bool[] wOnGround = r.Bools(16), shifterToggle = r.Bools(2);
        bool diffLock = r.Bool(), liftAxle = r.Bool(), liftAxleInd = r.Bool(), trLiftAxle = r.Bool(), trLiftAxleInd = r.Bool();
        bool autopark = r.Bool(), autoload = r.Bool();

        // ---------- Zone 6 (1640) fvector ----------
        r.At(1640);
        float[] cabinPos = r.F32s(3), headPos = r.F32s(3), hookPos = r.F32s(3);
        float[] wPosX = r.F32s(16), wPosY = r.F32s(16), wPosZ = r.F32s(16);
        float[] lv = r.F32s(3), av = r.F32s(3), la = r.F32s(3), aa = r.F32s(3), cabAV = r.F32s(3), cabAA = r.F32s(3);

        // ---------- Zone 7 (2000) fplacement ----------
        r.At(2000);
        float[] cabinOff = r.F32s(6), headOff = r.F32s(6);

        // ---------- Zone 8 (2200) dplacement ----------
        r.At(2200);
        double px = r.F64(), py = r.F64(), pz = r.F64(), heading = r.F64(), pitch = r.F64(), roll = r.F64();

        // ---------- Zone 9 (2300) strings ----------
        r.At(2300);
        string truckBrandId = r.Str(64), truckBrand = r.Str(64), truckId = r.Str(64), truckName = r.Str(64),
               cargoId = r.Str(64), cargo = r.Str(64), cityDstId = r.Str(64), cityDst = r.Str(64), compDstId = r.Str(64), compDst = r.Str(64),
               citySrcId = r.Str(64), citySrc = r.Str(64), compSrcId = r.Str(64), compSrc = r.Str(64), shifterType = r.Str(16),
               plate = r.Str(64), plateCountryId = r.Str(64), plateCountry = r.Str(64), jobMarket = r.Str(32);
        string fineOffence = r.Str(32), ferrySrc = r.Str(64), ferryDst = r.Str(64), ferrySrcId = r.Str(64), ferryDstId = r.Str(64),
               trainSrc = r.Str(64), trainDst = r.Str(64), trainSrcId = r.Str(64), trainDstId = r.Str(64);

        // ---------- Zone 10 (4000) / 11 (4200) ----------
        r.At(4000);
        ulong jobIncome = r.U64();
        r.At(4200);
        long cancelPenalty = r.I64(), delRevenue = r.I64(), fineAmount = r.I64(), tollAmount = r.I64(), ferryAmount = r.I64(), trainAmount = r.I64();

        // ---------- Zone 12 (4300) special ----------
        r.At(4300);
        bool onJob = r.Bool(), jobFinished = r.Bool(), jobCancelled = r.Bool(), jobDelivered = r.Bool(), fined = r.Bool(),
             tollgate = r.Bool(), ferry = r.Bool(), train = r.Bool(), refuel = r.Bool(), refuelPayed = r.Bool();

        // ---------- Zone 13 (4400) substances ----------
        r.At(4400);
        var substances = new List<string>();
        for (int i = 0; i < 25; i++) { var s = r.Str(64); if (s.Length > 0) substances.Add(s); }

        int nW = (int)Math.Min(truckWheelCount, WheelMax);
        var wheels = new JsonArray();
        for (int i = 0; i < nW; i++)
        {
            wheels.Add(new JsonObject
            {
                ["radius"] = J.N(wheelRadius[i]), ["steerable"] = wSteerable[i], ["simulated"] = wSimulated[i], ["powered"] = wPowered[i],
                ["liftable"] = wLiftable[i], ["onGround"] = wOnGround[i], ["substance"] = wheelSubstance[i], ["susp"] = J.N(wSusp[i]),
                ["velocity"] = J.N(wVel[i]), ["steering"] = J.N(wSteer[i]), ["rotation"] = J.N(wRot[i]), ["lift"] = J.N(wLift[i]),
                ["liftOffset"] = J.N(wLiftOff[i]), ["pos"] = J.V3(wPosX[i], wPosY[i], wPosZ[i]),
            });
        }

        // ---------- Zone 14 (6000) trailers ----------
        var trailers = new JsonArray();
        for (int t = 0; t < 10; t++)
        {
            int baseOff = 6000 + t * 1560;
            r.At(baseOff);
            bool[] tSteerable = r.Bools(16), tSimulated = r.Bools(16), tPowered = r.Bools(16), tLiftable = r.Bools(16);
            bool[] tOnGround = r.Bools(16);
            bool attached = r.Bool();
            r.At(baseOff + 84);
            uint[] tSubstance = r.U32s(16);
            uint tWheelCount = r.U32();
            float tCargoDamage = r.F32(), tWearChassis = r.F32(), tWearWheels = r.F32(), tWearBody = r.F32();
            float[] tSusp = r.F32s(16), tVel = r.F32s(16), tSteer = r.F32s(16), tRot = r.F32s(16), tLift = r.F32s(16), tLiftOff = r.F32s(16);
            float[] tRadius = r.F32s(16);
            float[] tLv = r.F32s(3), tAv = r.F32s(3), tLa = r.F32s(3), tAa = r.F32s(3);
            float[] tHook = r.F32s(3), tWx = r.F32s(16), tWy = r.F32s(16), tWz = r.F32s(16);
            r.At(baseOff + 872);
            double tx = r.F64(), ty = r.F64(), tz = r.F64(), th = r.F64(), tp = r.F64(), tr = r.F64();
            string tId = r.Str(64), tAcc = r.Str(64), tBody = r.Str(64), tBrandId = r.Str(64), tBrand = r.Str(64), tName = r.Str(64),
                   tChain = r.Str(64), tPlate = r.Str(64), tPlateCountry = r.Str(64), tPlateCountryId = r.Str(64);

            if (tId.Length == 0 && !attached) continue;

            int tn = (int)Math.Min(tWheelCount, WheelMax);
            var tWheels = new JsonArray();
            for (int i = 0; i < tn; i++)
            {
                tWheels.Add(new JsonObject
                {
                    ["radius"] = J.N(tRadius[i]), ["steerable"] = tSteerable[i], ["simulated"] = tSimulated[i], ["powered"] = tPowered[i],
                    ["liftable"] = tLiftable[i], ["onGround"] = tOnGround[i], ["substance"] = tSubstance[i], ["susp"] = J.N(tSusp[i]),
                    ["velocity"] = J.N(tVel[i]), ["steering"] = J.N(tSteer[i]), ["rotation"] = J.N(tRot[i]), ["lift"] = J.N(tLift[i]),
                    ["liftOffset"] = J.N(tLiftOff[i]), ["pos"] = J.V3(tWx[i], tWy[i], tWz[i]),
                });
            }
            trailers.Add(new JsonObject
            {
                ["index"] = t, ["attached"] = attached, ["id"] = tId, ["cargoAccessoryId"] = tAcc, ["bodyType"] = tBody,
                ["brandId"] = tBrandId, ["brand"] = tBrand, ["name"] = tName, ["chainType"] = tChain,
                ["plate"] = tPlate, ["plateCountry"] = tPlateCountry, ["plateCountryId"] = tPlateCountryId,
                ["cargoDamage"] = J.N(tCargoDamage),
                ["wear"] = new JsonObject { ["chassis"] = J.N(tWearChassis), ["wheels"] = J.N(tWearWheels), ["body"] = J.N(tWearBody) },
                ["wheelCount"] = tWheelCount, ["wheels"] = tWheels,
                ["hook"] = J.V3(tHook[0], tHook[1], tHook[2]),
                ["velocity"] = new JsonObject { ["linear"] = J.V3(tLv[0], tLv[1], tLv[2]), ["angular"] = J.V3(tAv[0], tAv[1], tAv[2]) },
                ["acceleration"] = new JsonObject { ["linear"] = J.V3(tLa[0], tLa[1], tLa[2]), ["angular"] = J.V3(tAa[0], tAa[1], tAa[2]) },
                ["pos"] = new JsonObject { ["x"] = J.N(tx, 3), ["y"] = J.N(ty, 3), ["z"] = J.N(tz, 3), ["heading"] = J.N(th, 5), ["pitch"] = J.N(tp, 5), ["roll"] = J.N(tr, 5) },
            });
        }

        string gameName = game switch { 1 => "ets2", 2 => "ats", _ => "unknown" };

        return new JsonObject
        {
            ["t"] = "frame",
            ["sdk"] = new JsonObject
            {
                ["active"] = sdkActive, ["paused"] = paused, ["time"] = time, ["simulatedTime"] = simTime, ["renderTime"] = renderTime,
                ["multiplayerTimeOffset"] = mpOffset, ["pluginRevision"] = pluginRev, ["game"] = gameName,
                ["gameVersion"] = $"{verMaj}.{verMin}", ["telemetryVersion"] = $"{telMaj}.{telMin}",
            },
            ["game"] = new JsonObject
            {
                ["timeAbs"] = timeAbs, ["scale"] = J.N(scale), ["restStop"] = restStop, ["maxTrailerCount"] = maxTrailerCount,
                ["substances"] = J.Arr(substances),
            },
            ["truck"] = new JsonObject
            {
                ["brand"] = truckBrand, ["brandId"] = truckBrandId, ["id"] = truckId, ["name"] = truckName,
                ["plate"] = plate, ["plateCountry"] = plateCountry, ["plateCountryId"] = plateCountryId,
                ["speed"] = J.N(speed), ["rpm"] = J.N(rpm, 1), ["rpmMax"] = J.N(rpmMax, 1),
                ["gear"] = gear, ["gearDashboard"] = gearDash, ["gears"] = gears, ["gearsReverse"] = gearsRev,
                ["shifterType"] = shifterType, ["shifterSlot"] = shifterSlot, ["selectorCount"] = selectorCount,
                ["shifterToggle"] = J.Arr(shifterToggle, 2),
                ["retarder"] = retarderBrake, ["retarderSteps"] = retarderSteps,
                ["cruise"] = cruise, ["cruiseSpeed"] = J.N(cruiseSpeed),
                ["input"] = new JsonObject { ["steer"] = J.N(uSteer), ["throttle"] = J.N(uThrottle), ["brake"] = J.N(uBrake), ["clutch"] = J.N(uClutch) },
                ["effective"] = new JsonObject { ["steer"] = J.N(gSteer), ["throttle"] = J.N(gThrottle), ["brake"] = J.N(gBrake), ["clutch"] = J.N(gClutch) },
                ["fuel"] = J.N(fuel, 2), ["fuelCapacity"] = J.N(fuelCap, 1), ["fuelWarningFactor"] = J.N(fuelWarnF),
                ["fuelAvgConsumption"] = J.N(fuelAvg, 5), ["fuelRange"] = J.N(fuelRange, 1),
                ["adblue"] = J.N(adblue, 2), ["adblueCapacity"] = J.N(adblueCap, 1), ["adblueWarningFactor"] = J.N(adblueWarnF),
                ["airPressure"] = J.N(airPressure, 2), ["airPressureWarning"] = J.N(airWarnV, 2), ["airPressureEmergency"] = J.N(airEmergV, 2),
                ["brakeTemperature"] = J.N(brakeTemp, 1),
                ["oilPressure"] = J.N(oilPressure, 2), ["oilPressureWarning"] = J.N(oilPressWarnV, 2), ["oilTemperature"] = J.N(oilTemp, 1),
                ["waterTemperature"] = J.N(waterTemp, 1), ["waterTemperatureWarning"] = J.N(waterTempWarnV, 1),
                ["batteryVoltage"] = J.N(battery, 2), ["batteryVoltageWarning"] = J.N(battWarnV, 2),
                ["warnings"] = new JsonObject
                {
                    ["airPressure"] = airWarn, ["airPressureEmergency"] = airEmerg, ["fuel"] = fuelWarn, ["adblue"] = adblueWarn,
                    ["oilPressure"] = oilWarn, ["waterTemperature"] = waterWarn, ["batteryVoltage"] = battWarn,
                },
                ["lights"] = new JsonObject
                {
                    ["dashboard"] = J.N(lightsDash), ["parking"] = lParking, ["beamLow"] = lLow, ["beamHigh"] = lHigh, ["beacon"] = lBeacon,
                    ["brake"] = lBrake, ["reverse"] = lReverse, ["hazard"] = lHazard, ["auxFront"] = auxFront, ["auxRoof"] = auxRoof,
                    ["blinkerLeftActive"] = blinkLA, ["blinkerRightActive"] = blinkRA, ["blinkerLeftOn"] = blinkLOn, ["blinkerRightOn"] = blinkROn,
                },
                ["parkBrake"] = parkBrake, ["motorBrake"] = motorBrake, ["electric"] = electric, ["engine"] = engine, ["wipers"] = wipers,
                ["differentialLock"] = diffLock, ["liftAxle"] = liftAxle, ["liftAxleIndicator"] = liftAxleInd,
                ["trailerLiftAxle"] = trLiftAxle, ["trailerLiftAxleIndicator"] = trLiftAxleInd,
                ["wear"] = new JsonObject
                {
                    ["engine"] = J.N(wEngine), ["transmission"] = J.N(wTrans), ["cabin"] = J.N(wCabin), ["chassis"] = J.N(wChassis), ["wheels"] = J.N(wWheels),
                },
                ["odometer"] = J.N(odometer, 2),
                ["gearDifferential"] = J.N(gearDiff), ["gearRatiosForward"] = J.Arr(ratiosFwd, (int)Math.Min(gears, 24u)),
                ["gearRatiosReverse"] = J.Arr(ratiosRev, (int)Math.Min(gearsRev, 8u)),
                ["wheelCount"] = truckWheelCount, ["wheels"] = wheels,
                ["hshifter"] = new JsonObject
                {
                    ["position"] = J.Arr(hsPosition, 32), ["bitmask"] = J.Arr(hsBitmask, 32), ["resulting"] = J.Arr(hsResulting, 32),
                },
                ["velocity"] = new JsonObject { ["linear"] = J.V3(lv[0], lv[1], lv[2]), ["angular"] = J.V3(av[0], av[1], av[2]) },
                ["acceleration"] = new JsonObject { ["linear"] = J.V3(la[0], la[1], la[2]), ["angular"] = J.V3(aa[0], aa[1], aa[2]) },
                ["cabin"] = new JsonObject
                {
                    ["position"] = J.V3(cabinPos[0], cabinPos[1], cabinPos[2]),
                    ["offset"] = J.Arr(cabinOff, 6), ["angularVelocity"] = J.V3(cabAV[0], cabAV[1], cabAV[2]),
                    ["angularAcceleration"] = J.V3(cabAA[0], cabAA[1], cabAA[2]),
                },
                ["head"] = new JsonObject { ["position"] = J.V3(headPos[0], headPos[1], headPos[2]), ["offset"] = J.Arr(headOff, 6) },
                ["hook"] = J.V3(hookPos[0], hookPos[1], hookPos[2]),
                ["pos"] = new JsonObject { ["x"] = J.N(px, 3), ["y"] = J.N(py, 3), ["z"] = J.N(pz, 3), ["heading"] = J.N(heading, 5), ["pitch"] = J.N(pitch, 5), ["roll"] = J.N(roll, 5) },
            },
            ["nav"] = new JsonObject { ["distance"] = J.N(routeDist, 1), ["time"] = J.N(routeTime, 1), ["speedLimit"] = J.N(speedLimit) },
            ["job"] = new JsonObject
            {
                ["onJob"] = onJob, ["cargo"] = cargo, ["cargoId"] = cargoId, ["cargoMass"] = J.N(cargoMass, 1), ["cargoDamage"] = J.N(jobCargoDamage),
                ["cargoLoaded"] = cargoLoaded, ["special"] = specialJob, ["market"] = jobMarket, ["income"] = jobIncome,
                ["deliveryTime"] = timeAbsDelivery, ["startingTime"] = jobStartingTime, ["finishedTime"] = jobFinishedTime,
                ["plannedDistanceKm"] = plannedKm, ["unitCount"] = unitCount, ["unitMass"] = J.N(unitMass, 1),
                ["citySrc"] = citySrc, ["citySrcId"] = citySrcId, ["companySrc"] = compSrc, ["companySrcId"] = compSrcId,
                ["cityDst"] = cityDst, ["cityDstId"] = cityDstId, ["companyDst"] = compDst, ["companyDstId"] = compDstId,
            },
            ["trailers"] = trailers,
            ["gameplay"] = new JsonObject
            {
                ["delivered"] = new JsonObject
                {
                    ["revenue"] = delRevenue, ["earnedXp"] = delXp, ["cargoDamage"] = J.N(delCargoDamage), ["distanceKm"] = J.N(delDistanceKm, 2),
                    ["deliveryTime"] = delDeliveryTime, ["autoparkUsed"] = autopark, ["autoloadUsed"] = autoload,
                },
                ["cancelled"] = new JsonObject { ["penalty"] = cancelPenalty },
                ["fine"] = new JsonObject { ["offence"] = fineOffence, ["amount"] = fineAmount },
                ["tollgate"] = new JsonObject { ["amount"] = tollAmount },
                ["ferry"] = new JsonObject { ["source"] = ferrySrc, ["target"] = ferryDst, ["sourceId"] = ferrySrcId, ["targetId"] = ferryDstId, ["amount"] = ferryAmount },
                ["train"] = new JsonObject { ["source"] = trainSrc, ["target"] = trainDst, ["sourceId"] = trainSrcId, ["targetId"] = trainDstId, ["amount"] = trainAmount },
                ["refuelAmount"] = J.N(refuelAmount, 2),
            },
            ["flags"] = new JsonObject
            {
                ["onJob"] = onJob, ["jobFinished"] = jobFinished, ["jobCancelled"] = jobCancelled, ["jobDelivered"] = jobDelivered,
                ["fined"] = fined, ["tollgate"] = tollgate, ["ferry"] = ferry, ["train"] = train, ["refuel"] = refuel, ["refuelPayed"] = refuelPayed,
            },
        };
    }
}
