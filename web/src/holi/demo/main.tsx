import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { HoliView } from "../HoliView";
import type { Holi } from "../Holi";
import { ACTIONS, EMOTIONS, type ActionName, type Emotion, type HoliCommand } from "../types";
import "./demo.css";

const EMO_RU: Record<Emotion, string> = {
  neutral: "Спокойствие", happy: "Радость", excited: "Восторг", curious: "Любопытство", thinking: "Размышление",
  confused: "Непонимание", sad: "Грусть", sleepy: "Сонливость", surprised: "Удивление", shy: "Смущение",
};
const ACT_RU: Record<ActionName, string> = {
  wave: "Помахать", hello: "Привет", point: "Показать", surprise: "Удивиться", shrug: "Развести руками",
  jump: "Прыжок", talk: "Жест", yawn: "Зевнуть", nod: "Кивнуть", shake: "Покачать головой",
  giggle: "Хихикнуть", think: "Задуматься", lookAround: "Оглядеться", stretch: "Потянуться",
};
const SAMPLE: HoliCommand[] = [
  { emotion: "curious", look: "camera" },
  { speak: "start", action: "talk" },
  { emotion: "happy", action: "wave" },
  { speak: "stop", emotion: "neutral", look: "reset" },
];

function Demo() {
  const holi = useRef<Holi | null>(null);
  const target = useRef<HTMLButtonElement>(null);
  const [emo, setEmo] = useState<Emotion>("neutral");
  const [idle, setIdle] = useState(true);
  const [speaking, setSpeaking] = useState(false);
  const [follow, setFollow] = useState(true);
  const [log, setLog] = useState<string[]>([]);
  const [fps, setFps] = useState(0);
  const [json, setJson] = useState(JSON.stringify(SAMPLE, null, 1));

  const add = (s: string) => setLog((l) => [s, ...l].slice(0, 5));
  useEffect(() => {
    let n = 0, t0 = performance.now(), raf = 0;
    const loop = (t: number) => { n++; if (t - t0 > 1000) { setFps(Math.round((n * 1000) / (t - t0))); n = 0; t0 = t; } raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const ready = (h: Holi) => {
    holi.current = h;
    (window as unknown as { holi: Holi }).holi = h; // for the console
    h.on("emotion", (e) => setEmo(e as Emotion));
    h.on("tap", (n) => add(`касание ×${n}`));
    h.on("actionend", (d) => { const { action, result } = d as { action: string; result: string }; add(`${action}: ${result}`); });
  };

  return (
    <div className="hd">
      <header>
        <h1>Холи</h1>
        <p>Живой 3D-персонаж HolyMarket. Наведите курсор или коснитесь его.</p>
      </header>
      <section className="stage">
        <HoliView className="holi" onReady={ready} />
        <div className="badge">{EMO_RU[emo]} · {fps} fps</div>
        <button ref={target} className="target" onClick={() => holi.current?.play("point", { target: target.current! })}>Сюда!</button>
      </section>

      <section className="panel">
        <h2>Эмоции</h2>
        <div className="chips">
          {EMOTIONS.map((e) => (
            <button key={e} className={e === emo ? "on" : ""} onClick={() => holi.current?.setEmotion(e)}>{EMO_RU[e]}</button>
          ))}
        </div>
        <h2>Движения</h2>
        <div className="chips">
          {ACTIONS.map((a) => (
            <button key={a} onClick={() => holi.current?.play(a, a === "point" ? { target: target.current! } : {})}>{ACT_RU[a]}</button>
          ))}
        </div>
        <h2>Режимы</h2>
        <div className="chips">
          <button className={follow ? "on" : ""} onClick={() => { const v = !follow; setFollow(v); holi.current?.lookAt(v ? "pointer" : "camera"); }}>Следить за курсором</button>
          <button className={idle ? "on" : ""} onClick={() => { const v = !idle; setIdle(v); holi.current?.setIdle(v); }}>Самостоятельность</button>
          <button className={speaking ? "on" : ""} onClick={() => { const v = !speaking; setSpeaking(v); v ? holi.current?.startSpeaking() : holi.current?.stopSpeaking(); }}>Говорит</button>
        </div>
        <h2>Команды для будущего ИИ</h2>
        <textarea value={json} onChange={(e) => setJson(e.target.value)} rows={7} spellCheck={false} />
        <div className="chips">
          <button onClick={async () => { try { await holi.current?.command(JSON.parse(json)); add("команды выполнены"); } catch (e) { add("ошибка JSON"); } }}>Выполнить</button>
        </div>
        <ul className="log">{log.map((l, i) => <li key={i}>{l}</li>)}</ul>
      </section>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Demo /></StrictMode>);
