# Холи — 2D-маскот HolyMarket

Живой персонаж на SVG без 3D и внешних библиотек. Тело и руки — слои, вырезанные из утверждённого рендера
(`assets/*.webp`, ~22 КБ), лицо (глаза, веки, зрачки, брови, рот) — векторные слои поверх, в точных координатах рендера.
Демо: `holi.html` (`npm run dev` → `/holi.html`).

## Архитектура

| Файл | Что делает |
|---|---|
| `types.ts` | Каналы позы (числа: тело, лицо, глаза, веки, брови, рот, руки, эффекты), типы API и команд для ИИ |
| `pose.ts` | Нейтральная поза, сглаживание каналов, вспомогательные кривые |
| `rig.ts` | Риг: слои тела и рук из рендера + векторное лицо и эффекты. Рисует любую позу |
| `assets/` | `body.webp` (тело с очищенной маской лица), `armL.webp`, `armR.webp` |
| `emotions.ts` | 9 эмоций: поза всего тела + входная анимация + фоновые движения + частота моргания |
| `animations.ts` | 13 движений: процедурные функции времени (set/add по каналам) |
| `Holi.ts` | Живой персонаж: слои (эмоция → дыхание/парение → взгляд → движения по приоритету → речь → моргание), сглаживание, API |
| `HoliView.tsx` | React-обёртка |

Слои каждого кадра: эмоция (плавный переход 0,45 с) → дыхание, парение, покачивание,
колыхание низа → взгляд за курсором/целью → движения по приоритету → рот при речи → моргание.

Приоритеты: фоновые 1, реакция на наведение 2, вход в эмоцию 3, вызовы из кода 4,
касание 5, `command()` 6. Менее важное движение отклоняется или ждёт (`wait`).

## API

```js
holi.setEmotion("happy", { intensity: 1, duration: 3 })
await holi.playAnimation("wave")          // "done" | "interrupted" | "rejected"
holi.setState("thinking")                 // idle, listening, thinking, talking, sleeping, celebrating
holi.lookAt(element)                      // "pointer" | "front" | "none" | {x,y} | Element
holi.say("Привет!")                       // говорит время по длине текста
holi.startTalking(); holi.setVoiceLevel(0.7); holi.stopTalking()
holi.command({ emotion: "curious", animation: "nod", look: "front" })
holi.reset()
holi.on("tap", n => …)                    // ready, emotion, state, animationstart/end, talkstart/end, tap, hoverstart/end
```

Расширение: `defineEmotion(name, def)`, `defineAnimation(name, def)`, `defineState(name, def)`.

## Производительность

- Один общий `requestAnimationFrame` на все экземпляры; вне экрана и в скрытой вкладке — 0 работы.
- В спокойном состоянии 30 кадров/с, при движении — 60.
- Атрибуты SVG пишутся только при изменении.
- `prefers-reduced-motion`: без парения и фоновых движений, мимика остаётся.
- До 44 px включается упрощённый вид: толще линии лица, без мелких деталей.
