import React, { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Coins, Zap, Timer, ShoppingCart, RotateCcw, Settings, Trophy, Upload, Download, Award, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";

// --- Helpers ---
const fmt = (n:number) => {
  if (!isFinite(n)) return "∞";
  if (n < 1000) return n.toFixed(0);
  const units = ["K","M","B","T","Qa","Qi","Sx","Sp","Oc","No","De"]; // good enough for a demo
  let u = -1;
  while (Math.abs(n) >= 1000 && u < units.length - 1) { n /= 1000; u++; }
  return `${n.toFixed(2)}${units[u] ?? ""}`;
};

// --- Types ---
type Upgrade = {
  id: string;
  name: string;
  desc: string;
  baseCost: number;
  costScale: number; // multiplicative cost growth per purchase
  cpc: number; // click power added per unit
  cps: number; // passive per second added per unit
  amount: number; // owned
  icon: React.ReactNode;
};

type GameState = {
  coins: number;
  totalCoins: number;
  totalClicks: number;
  perClick: number; // derived: 1 + sum(upgrades.cpc) * (1+prestigeMulti)
  perSecond: number; // derived: sum(upgrades.cps) * (1+prestigeMulti)
  prestige: number; // total prestige points
  prestigeMulti: number; // e.g., 0.1 per point => 10% per point
  upgrades: Upgrade[];
  achievements: string[]; // ids achieved
  lastSavedAt: number; // ms
};

const BASE_UPGRADES: Omit<Upgrade, "amount">[] = [
  { id: "cpc1", name: "Finger Strength", desc: "+1 click power", baseCost: 15, costScale: 1.15, cpc: 1, cps: 0, icon: <Zap className="w-4 h-4" /> },
  { id: "cps1", name: "Auto Clicker", desc: "+0.2 / sec", baseCost: 50, costScale: 1.18, cpc: 0, cps: 0.2, icon: <Timer className="w-4 h-4" /> },
  { id: "cpc2", name: "Ergonomic Mouse", desc: "+5 click power", baseCost: 500, costScale: 1.2, cpc: 5, cps: 0, icon: <ShoppingCart className="w-4 h-4" /> },
  { id: "cps2", name: "Coding Bot", desc: "+3 / sec", baseCost: 2200, costScale: 1.22, cpc: 0, cps: 3, icon: <Sparkles className="w-4 h-4" /> },
  { id: "cps3", name: "Server Farm", desc: "+20 / sec", baseCost: 15000, costScale: 1.25, cpc: 0, cps: 20, icon: <Zap className="w-4 h-4" /> },
  { id: "cpc3", name: "Quantum Cursor", desc: "+50 click power", baseCost: 90000, costScale: 1.28, cpc: 50, cps: 0, icon: <Sparkles className="w-4 h-4" /> },
];

const initialUpgrades: Upgrade[] = BASE_UPGRADES.map(u => ({...u, amount: 0}));

const DEFAULT_STATE: GameState = {
  coins: 0,
  totalCoins: 0,
  totalClicks: 0,
  perClick: 1,
  perSecond: 0,
  prestige: 0,
  prestigeMulti: 0.1, // +10% per prestige point
  upgrades: initialUpgrades,
  achievements: [],
  lastSavedAt: Date.now(),
};

const SAVE_KEY = "clicker.save.v1";

function computeDerived(state: GameState) {
  const baseCpc = 1 + state.upgrades.reduce((s,u)=>s + u.cpc * u.amount, 0);
  const baseCps = state.upgrades.reduce((s,u)=>s + u.cps * u.amount, 0);
  const mult = 1 + state.prestige * state.prestigeMulti;
  const perClick = baseCpc * mult;
  const perSecond = baseCps * mult;
  return { perClick, perSecond };
}

function costFor(u: Upgrade): number {
  // geometric cost growth: base * scale^amount
  return u.baseCost * Math.pow(u.costScale, u.amount);
}

// --- Reducer ---
type Action =
  | { type: "CLICK" }
  | { type: "TICK"; dt: number } // seconds
  | { type: "BUY"; id: string }
  | { type: "RESET" }
  | { type: "LOAD"; payload: GameState }
  | { type: "PRESTIGE" }
  ;

function reducer(state: GameState, action: Action): GameState {
  switch(action.type){
    case "LOAD": {
      const loaded = action.payload;
      const { perClick, perSecond } = computeDerived(loaded);
      return { ...loaded, perClick, perSecond };
    }
    case "CLICK": {
      const coins = state.coins + state.perClick;
      const totalCoins = state.totalCoins + state.perClick;
      const totalClicks = state.totalClicks + 1;
      return { ...state, coins, totalCoins, totalClicks };
    }
    case "TICK": {
      const gained = state.perSecond * action.dt;
      const coins = state.coins + gained;
      const totalCoins = state.totalCoins + gained;
      return { ...state, coins, totalCoins };
    }
    case "BUY": {
      const idx = state.upgrades.findIndex(u => u.id === action.id);
      if (idx < 0) return state;
      const u = state.upgrades[idx];
      const price = costFor(u);
      if (state.coins < price) return state; // can't afford
      const nextUpgrades = [...state.upgrades];
      nextUpgrades[idx] = { ...u, amount: u.amount + 1 };
      const next = { ...state, coins: state.coins - price, upgrades: nextUpgrades };
      const { perClick, perSecond } = computeDerived(next);
      return { ...next, perClick, perSecond };
    }
    case "PRESTIGE": {
      // Convert totalCoins into prestige points with sqrt scaling
      const pts = Math.floor(Math.sqrt(state.totalCoins / 1_000_000)); // 1M coins => 1 point
      if (pts <= 0) return state;
      return {
        ...DEFAULT_STATE,
        prestige: state.prestige + pts,
        lastSavedAt: Date.now(),
        // keep upgrades reset; only prestige increases multiplier
        ...computeDerived({ ...DEFAULT_STATE, prestige: state.prestige + pts, upgrades: DEFAULT_STATE.upgrades }),
      };
    }
    case "RESET": {
      return { ...DEFAULT_STATE, lastSavedAt: Date.now(), ...computeDerived(DEFAULT_STATE) };
    }
    default:
      return state;
  }
}

export default function ClickerGame(){
  const [state, dispatch] = useReducer(reducer, DEFAULT_STATE);
  const [loaded, setLoaded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [importText, setImportText] = useState("");
  const tickRef = useRef<number | null>(null);

  // Load
  useEffect(()=>{
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw){
      try{
        const parsed: GameState = JSON.parse(raw);
        // offline gains
        const now = Date.now();
        const seconds = Math.max(0, (now - (parsed.lastSavedAt ?? now)) / 1000);
        const derived = computeDerived(parsed);
        parsed.coins += derived.perSecond * seconds;
        parsed.totalCoins += derived.perSecond * seconds;
        parsed.lastSavedAt = now;
        dispatch({ type: "LOAD", payload: { ...parsed, ...derived } });
      }catch{}
    } else {
      dispatch({ type: "LOAD", payload: { ...DEFAULT_STATE, ...computeDerived(DEFAULT_STATE) } });
    }
    setLoaded(true);
  },[]);

  // Save
  useEffect(()=>{
    if (!loaded) return;
    const toSave = { ...state, lastSavedAt: Date.now() };
    localStorage.setItem(SAVE_KEY, JSON.stringify(toSave));
  }, [state, loaded]);

  // Game loop (60 FPS tick accumulator -> 10Hz logical)
  useEffect(()=>{
    let last = performance.now();
    const step = (t:number)=>{
      const dt = (t - last) / 1000;
      last = t;
      // accumulate in 0.1s chunks for stability
      const chunks = Math.floor(dt / 0.1);
      if (chunks > 0) {
        dispatch({ type: "TICK", dt: chunks * 0.1 });
      }
      tickRef.current = requestAnimationFrame(step);
    };
    tickRef.current = requestAnimationFrame(step);
    return ()=>{ if (tickRef.current) cancelAnimationFrame(tickRef.current); };
  },[]);

  const canPrestige = useMemo(()=> Math.floor(Math.sqrt(state.totalCoins / 1_000_000)) > 0, [state.totalCoins]);

  const totalCpcFromUpgrades = state.upgrades.reduce((s,u)=>s + u.cpc * u.amount, 0);
  const totalCpsFromUpgrades = state.upgrades.reduce((s,u)=>s + u.cps * u.amount, 0);
  const mult = 1 + state.prestige * state.prestigeMulti;

  const exportSave = async () => {
    const data = localStorage.getItem(SAVE_KEY) ?? "";
    try{
      await navigator.clipboard.writeText(data);
      setCopied(true);
      setTimeout(()=>setCopied(false), 1200);
    }catch{
      // ignore
    }
  };

  const importSave = () => {
    try{
      const parsed: GameState = JSON.parse(importText);
      dispatch({ type: "LOAD", payload: { ...parsed, ...computeDerived(parsed) } });
      setImportText("");
    }catch{
      alert("Invalid save data");
    }
  };

  return (
    <div className="min-h-screen w-full bg-gradient-to-b from-zinc-900 via-zinc-900 to-black text-zinc-100 p-4 md:p-8">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Header */}
        <header className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Coins className="w-8 h-8" />
            <h1 className="text-2xl md:text-3xl font-bold">Tiny Clicker</h1>
          </div>
          <div className="flex items-center gap-2 text-sm opacity-80">
            <Award className="w-4 h-4" /> Prestige: <span className="font-semibold">{state.prestige}</span>
            <span className="ml-2">Multiplier: x{mult.toFixed(2)}</span>
          </div>
        </header>

        {/* Stats */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Card className="bg-zinc-800/50 backdrop-blur">
            <CardHeader className="pb-2"><CardTitle className="text-sm">Coins</CardTitle></CardHeader>
            <CardContent className="text-2xl font-bold">{fmt(state.coins)}</CardContent>
          </Card>
          <Card className="bg-zinc-800/50 backdrop-blur">
            <CardHeader className="pb-2"><CardTitle className="text-sm">Per Click</CardTitle></CardHeader>
            <CardContent className="text-2xl font-bold">{fmt(state.perClick)}</CardContent>
          </Card>
          <Card className="bg-zinc-800/50 backdrop-blur">
            <CardHeader className="pb-2"><CardTitle className="text-sm">Per Second</CardTitle></CardHeader>
            <CardContent className="text-2xl font-bold">{fmt(state.perSecond)}</CardContent>
          </Card>
          <Card className="bg-zinc-800/50 backdrop-blur">
            <CardHeader className="pb-2"><CardTitle className="text-sm">Total Clicks</CardTitle></CardHeader>
            <CardContent className="text-2xl font-bold">{fmt(state.totalClicks)}</CardContent>
          </Card>
        </div>

        <div className="grid md:grid-cols-2 gap-6 items-stretch">
          {/* Click Area */}
          <Card className="bg-zinc-800/60 backdrop-blur flex flex-col justify-between">
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Coins className="w-5 h-5" /> Click!</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col items-center gap-6">
                <AnimatePresence>
                  <motion.div
                    key={`coin-${state.totalClicks}`}
                    initial={{ scale: 0.9, y: 6, opacity: 0.7 }}
                    animate={{ scale: 1, y: 0, opacity: 1 }}
                    exit={{ scale: 1.1, opacity: 0 }}
                    transition={{ type: "spring", stiffness: 200, damping: 12 }}
                    className="text-6xl md:text-7xl font-extrabold"
                  >
                    +{fmt(state.perClick)}
                  </motion.div>
                </AnimatePresence>
                <motion.button
                  onClick={()=>dispatch({ type: "CLICK" })}
                  whileTap={{ scale: 0.95 }}
                  className="w-56 h-56 rounded-full bg-zinc-900 border border-zinc-700 shadow-2xl text-xl font-bold flex items-center justify-center"
                >
                  <div className="flex items-center gap-3">
                    <Coins className="w-6 h-6" />
                    Tap to earn
                  </div>
                </motion.button>
                <div className="w-full">
                  <Progress value={Math.min(100, (state.coins % 1000) / 10)} className="h-2 bg-zinc-700" />
                  <div className="text-xs mt-1 opacity-70">Next big milestone at {fmt(Math.ceil(state.coins/1000)*1000)}</div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Shop & Controls */}
          <div className="grid gap-6">
            <Card className="bg-zinc-800/60 backdrop-blur">
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><ShoppingCart className="w-5 h-5" /> Shop</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {state.upgrades.map((u)=>{
                  const price = costFor(u);
                  const afford = state.coins >= price;
                  return (
                    <div key={u.id} className="flex items-center justify-between gap-3 p-3 rounded-xl bg-zinc-900/60 border border-zinc-700">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 font-semibold">{u.icon}{u.name} <span className="text-xs px-2 py-0.5 rounded-full bg-zinc-700/60">x{u.amount}</span></div>
                        <div className="text-xs opacity-80">{u.desc} {u.cpc>0?`(+${u.cpc} cpc)`:""} {u.cps>0?`(+${u.cps}/s)`:""}</div>
                      </div>
                      <div className="text-right mr-2">
                        <div className="text-sm">Cost: {fmt(price)}</div>
                      </div>
                      <Button disabled={!afford} onClick={()=>dispatch({ type: "BUY", id: u.id })}>
                        Buy
                      </Button>
                    </div>
                  );
                })}
              </CardContent>
            </Card>

            <Card className="bg-zinc-800/60 backdrop-blur">
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><Trophy className="w-5 h-5" /> Milestones</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-2 text-sm">
                <div className="p-2 rounded-lg bg-zinc-900/60 border border-zinc-700">Total: {fmt(state.totalCoins)}</div>
                <div className="p-2 rounded-lg bg-zinc-900/60 border border-zinc-700">Clicks: {fmt(state.totalClicks)}</div>
                <div className="p-2 rounded-lg bg-zinc-900/60 border border-zinc-700">Upgrade CPC: +{fmt(totalCpcFromUpgrades)}</div>
                <div className="p-2 rounded-lg bg-zinc-900/60 border border-zinc-700">Upgrade CPS: +{fmt(totalCpsFromUpgrades)}/s</div>
              </CardContent>
            </Card>

            <div className="grid grid-cols-2 gap-4">
              <Button onClick={()=>dispatch({ type: "PRESTIGE" })} disabled={!canPrestige} className="w-full">
                Prestige (reset for boost)
              </Button>
              <Button variant="secondary" onClick={()=>dispatch({ type: "RESET" })} className="w-full">
                <RotateCcw className="w-4 h-4 mr-2"/> Reset
              </Button>
            </div>

            <Card className="bg-zinc-800/60 backdrop-blur">
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><Settings className="w-5 h-5" /> Save & Transfer</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex gap-2">
                  <Button onClick={exportSave}><Upload className="w-4 h-4 mr-2"/> Copy Save</Button>
                  <span className={`text-sm ${copied?"opacity-100":"opacity-0"}`}>Copied!</span>
                </div>
                <div className="flex gap-2">
                  <Input placeholder="Paste save JSON here" value={importText} onChange={(e)=>setImportText(e.target.value)} />
                  <Button onClick={importSave}><Download className="w-4 h-4 mr-2"/> Import</Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>

        <footer className="text-center text-xs opacity-60 pt-4">
          Tip: Prestige becomes available around 1,000,000 total coins. Each point gives +10% to all income.
        </footer>
      </div>
    </div>
  );
}
