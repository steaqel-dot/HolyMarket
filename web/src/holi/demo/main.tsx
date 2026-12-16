import { StrictMode, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { HoliView } from "../HoliView";
import type { Holi } from "../Holi";
import { ANIMATIONS, EMOTIONS, STATES, type AnimationName, type Emotion, type HoliCommand, type StateName } from "../types";
import "./demo.css";

const EMO: Record<string, string> = {
  neutral: "Обычное", happy: "Радость", excited: "Восторг", curious: "Любопытство", thinking: "Задумчивость",
  sleepy: "Сонливость", surprised: "Удивление", sad: "Грусть", embarrassed: "Смущение",
};
const ANI: Record<string, string> = {
  wave: "Помахать", hello: "Привет", jump: "Прыжок", talk: "Жесты речи", stretch: "Потянуться", yawn: "Зевнуть",
  surprise: "Удивиться", nod: "Кивнуть", shake: "Покачать головой", lookAround: "Оглядеться", giggle: "Хихикнуть",
  shrug: "Пожать плечами", think: "Задуматься",
};
const STA: Record<string, string> = {
  idle: "Ожидание", listening: "Слушает", thinking: "Думает", talking: "Говорит", sleeping: "Спит", celebrating: "Празднует",
};
const SAMPLE: HoliCommand[] = [
  { state: "listening" },
  { emotion: "happy", say: "Нашёл для тебя отличную цену!" },
  { animation: "wave" },
];

declare global { interface Window { holi?: Holi } }

function Demo() {
  const holi = useRef<Holi | null>(null);
  const [emo, setEmo] = useState<Emotion>("neutral");
  const [state, setState] = useState<StateName>("idle");
  const [talking, setTalking] = useState(false);
  const [idle, setIdle] = useState(true);
  const [dark, setDark] = useState(false);
  const [json, setJson] = useState(JSON.stringify(SAMPLE, null, 1));
  const [log, setLog] = useState<string[]>([]);
  const add = (s: string) => setLog((l) => [s, ...l].slice(0, 4));

  const ready = (h: Holi) => {
    holi.current = h;
    window.holi = h;
    h.on("emotion", (e) => setEmo(e as Emotion));
    h.on("state", (s) => setState(s as StateName));
    h.on("talkstart", () => setTalking(true));
    h.on("talkend", () => setTalking(false));
    h.on("tap", (n) => add(`касание ×${n}`));
    h.on("animationend", (d) => { const { animation, result } = d as { animation: string; result: string }; if (animation !== "notice") add(`${ANI[animation] ?? animation}: ${result}`); });
  };

  return (
    <div className={`hd ${dark ? "dark" : ""}`}>
      <header>
        <div>
          <h1>Холи</h1>
          <p>Живой 2D-маскот HolyMarket. Наведите курсор, коснитесь его, включите эмоцию или движение.</p>
        </div>
        <button className="theme" onClick={() => setDark(!dark)}>{dark ? "Светлый фон" : "Тёмный фон"}</button>
      </header>

      <main>
        <section className="stage">
          <HoliView className="big" onReady={ready} />
          <div className="badge">{EMO[emo] ?? emo}{talking ? " · говорит" : ""}</div>
        </section>

        <section className="panel">
          <h2>Эмоции</h2>
          <div className="chips">
            {EMOTIONS.map((e) => <button key={e} className={e === emo ? "on" : ""} onClick={() => holi.current?.setEmotion(e)}>{EMO[e]}</button>)}
          </div>
          <h2>Движения</h2>
          <div className="chips">
            {ANIMATIONS.map((a) => <button key={a} onClick={() => holi.current?.playAnimation(a as AnimationName)}>{ANI[a]}</button>)}
          </div>
          <h2>Состояния для ассистента</h2>
          <div className="chips">
            {STATES.map((s) => <button key={s} className={s === state ? "on" : ""} onClick={() => holi.current?.setState(s)}>{STA[s]}</button>)}
          </div>
          <h2>Режимы</h2>
          <div className="chips">
            <button className={talking ? "on" : ""} onClick={() => (talking ? holi.current?.stopTalking() : holi.current?.startTalking())}>Говорит</button>
            <button className={idle ? "on" : ""} onClick={() => { const v = !idle; setIdle(v); holi.current?.setIdle(v); }}>Самостоятельность</button>
            <button onClick={() => { holi.current?.reset(); setIdle(true); }}>Сброс</button>
          </div>
          <h2>Команда от ИИ (JSON)</h2>
          <textarea value={json} onChange={(e) => setJson(e.target.value)} rows={6} spellCheck={false} />
          <div className="row">
            <button className="run" onClick={() => { try { holi.current?.command(JSON.parse(json)); add("команда выполнена"); } catch (e) { add("ошибка JSON: " + (e as Error).message); } }}>Выполнить</button>
            <span className="log">{log.join(" · ")}</span>
          </div>
        </section>
      </main>

      <section className="block">
        <h2>Все эмоции</h2>
        <div className="grid">
          {EMOTIONS.map((e) => (
            <figure key={e}><HoliView size={120} emotion={e} interactive={false} idle={false} look="front" /><figcaption>{EMO[e]}</figcaption></figure>
          ))}
        </div>
      </section>

      <section className="block">
        <h2>Размеры</h2>
        {["light", "dark", "brand"].map((bg) => (
          <div key={bg} className={`sizes ${bg}`}>
            {[96, 64, 32, 24, 16].map((s) => (
              <figure key={s}><HoliView size={s} interactive={false} look="front" /><figcaption>{s} px</figcaption></figure>
            ))}
          </div>
        ))}
      </section>

      <section className="block">
        <h2>В интерфейсе HolyMarket</h2>
        <div className="ui">
          {["dark", "light"].map((th) => (
            <div key={th} className={`app ${th}`}>
              <div className="card">
                <div className="thumb">⭐</div>
                <div className="meta">
                  <b>Telegram Stars · 500</b>
                  <span>649 ₽</span>
                  <div className="tip"><HoliView size={24} interactive={false} look="front" emotion="happy" /> Холи: лучшая цена сегодня</div>
                </div>
              </div>
              <div className="chat">
                <HoliView size={56} interactive={false} look="front" state="talking" />
                <div className="bubble">Нашёл 3 предложения дешевле. Показать?</div>
              </div>
              <div className="empty">
                <HoliView size={88} interactive={false} emotion="sad" />
                <b>Корзина пуста</b>
                <span>Холи грустит без покупок</span>
              </div>
            </div>
          ))}
        </div>
        <p className="note">Цены и товары в макете — пример.</p>
      </section>

      <section className="block">
        <h2>API</h2>
        <pre>{`holi.setEmotion("happy")             // эмоция (intensity, duration)
holi.playAnimation("wave")          // движение → Promise<"done"|"interrupted"|"rejected">
holi.setState("thinking")           // idle | listening | thinking | talking | sleeping | celebrating
holi.lookAt(element)                // "pointer" | "front" | {x,y} | элемент
holi.say("Привет!")                 // говорить время, рассчитанное по тексту
holi.startTalking(); holi.setVoiceLevel(0.6); holi.stopTalking()
holi.command({ emotion: "curious", animation: "nod" })   // одна точка входа для ИИ
holi.reset()`}</pre>
      </section>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Demo /></StrictMode>);
