// «Аккаунты»: first the two groups, then the platforms of the chosen group.
import type { Nav } from "../App";
import { useCounts } from "../counts";
import { haptic } from "../tg";
import { TAGLINE } from "../tone";
import { CatTile } from "../ui/CatTile";

type Group = "games" | "social";

export function Accounts({ nav, group }: { nav: Nav; group?: Group }) {
  const all = nav.meta?.categories ?? [];
  const counts = useCounts();
  const games = all.filter((c) => (c.group ?? "games") === "games");
  const social = all.filter((c) => c.group === "social");
  const sum = (l: typeof all) => counts ? l.reduce((a, c) => a + (counts[c.slug] ?? 0), 0) : null;

  if (!group) {
    const open = (g: Group) => () => { haptic("light"); nav.push({ name: "accounts", group: g }); };
    return (
      <div className="accounts">
        <section className="band page-title rise">
          <p className="kicker">Проверенные аккаунты · выдача сразу</p>
          <h1>Аккаунты</h1>
        </section>
        <div className="band tiles2">
          <CatTile slug="steam" slot="acc.games" title="Игровые аккаунты" count={sum(games)} size="hero"
            sub={`${games.length} платформ`} onOpen={open("games")} />
          <CatTile slug="telegram" slot="acc.social" title="Соцсети и сервисы" count={sum(social)} size="wide"
            sub={`${social.length} платформ`} onOpen={open("social")} />
        </div>
      </div>
    );
  }

  const inGroup = group === "games" ? games : social;
  const lead = group === "games" ? "steam" : "telegram";
  const cats = [...inGroup.filter((c) => c.slug === lead), ...inGroup.filter((c) => c.slug !== lead)];
  return (
    <div className="accounts">
      <section className="band page-title rise">
        <p className="kicker">{cats.length} платформ · данные для входа сразу после оплаты</p>
        <h1>{group === "games" ? "Игровые аккаунты" : "Соцсети и сервисы"}</h1>
      </section>
      <div className="tiles2 band">
        {cats.length === 0
          ? Array.from({ length: 6 }, (_, i) => <div key={i} className="ct ct-sq sk" />)
          : cats.map((c, i) => (
            <CatTile key={c.slug} slug={c.slug} title={c.title} count={counts?.[c.slug] ?? null} sub={TAGLINE[c.slug]}
              size={i === 0 ? "hero" : i % 5 === 3 ? "wide" : "sq"} index={i}
              onOpen={() => { haptic("light"); nav.push({ name: "catalog", cat: c.slug }); }} />
          ))}
      </div>
    </div>
  );
}
