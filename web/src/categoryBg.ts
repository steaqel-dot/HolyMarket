// Pictures per category, all uploaded by the owner in the admin («Картинки»):
//   cat.<slug>   — the category card in «Аккаунты»
//   cover.<slug> — lot covers without a seller photo, the hit card, small icons
// Nothing is bundled with the app: without an upload the drawn scene or the
// colour gradient is shown.
import { media } from "./media";

export function categoryBg(slug: string | null | undefined): { src: string; pos: string } | null {
  const src = slug ? media(`cat.${slug}`) : null;
  return src ? { src, pos: "50% 50%" } : null;
}

export function catThumb(slug: string | null | undefined): string | null {
  return slug ? media(`cover.${slug}`) ?? media(`cat.${slug}`) : null;
}

/** Background for a lot without a seller image. */
export function lotBg(category: string | null | undefined, _id: number): { src: string; pos?: string; crop?: boolean } | null {
  const src = category ? media(`cover.${category}`) : null;
  return src ? { src } : null;
}
