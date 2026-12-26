/**
 * What is known about the ComfyUIs on this computer. Looking happens in the background, one drive after the other in two
 * lanes; whoever asks gets what was found so far and hears when there is more. The drives are searched once and again when
 * the user asks, so a hard disk that has gone to sleep is not woken every minute.
 */
import { inspect, knownInstalls, likelyPlaces, sameApp, searchPlaces, type Installation } from "./locate.ts";

/** How long an answer waits for a search under way, and how long the usual folders count as looked at. */
const PATIENCE_MS = 1500, AGAIN_MS = 60_000, MAX_FOUND = 20;
interface Place { look(): Promise<Installation[]>; items: Installation[]; at: number; flight: Promise<void> | null }

export class Finder {
  private readonly env: NodeJS.ProcessEnv;
  private readonly managedRoot: string;
  private readonly wanted: () => string | null;
  private readonly changed: () => void;
  private readonly places = new Map<string, Place>();
  private readonly drives: string[];
  private searching: Promise<void> | null = null;
  private chosen: { folder: string; place: Place } | null = null;

  constructor(options: { env: NodeJS.ProcessEnv; managedRoot: string; wanted(): string | null; changed(): void }) {
    this.env = options.env; this.managedRoot = options.managedRoot; this.wanted = options.wanted; this.changed = options.changed;
    this.places.set("known", this.place(() => knownInstalls(this.env, this.managedRoot)));
    for (const [name, folders] of likelyPlaces(this.env)) this.places.set(name, this.place(() => searchPlaces(folders, this.managedRoot, name.length === 1)));
    this.drives = [...this.places.keys()].filter((name) => name !== "known" && name !== "home");
  }
  private place(look: Place["look"]): Place { return { look, items: [], at: 0, flight: null }; }

  private look(place: Place): Promise<void> {
    return place.flight ??= (async () => {
      const before = JSON.stringify(place.items);
      place.items = await place.look().catch(() => []);
      place.at = Date.now(); place.flight = null;
      if (JSON.stringify(place.items) !== before) this.changed();
    })();
  }
  /** Starts what is due. `again`: the user asked, so everything is looked at once more. */
  search(again = false): Promise<void> {
    const due = (place: Place): boolean => again || Date.now() - place.at > AGAIN_MS, first = ["known", "home"].map((name) => this.places.get(name)!).filter(due).map((place) => this.look(place));
    const drives = this.drives.filter((name) => again || this.places.get(name)!.at === 0);
    if (drives.length && !this.searching) {
      const lane = async (names: string[]): Promise<void> => { for (const name of names) await this.look(this.places.get(name)!); };
      this.searching = Promise.all([lane(drives.filter((_, at) => at % 2 === 0)), lane(drives.filter((_, at) => at % 2 === 1))]).then(() => { this.searching = null; this.changed(); });
    }
    const chosen = this.wantedPlace();
    if (chosen && due(chosen)) first.push(this.look(chosen));
    return Promise.all([...first, ...this.searching ? [this.searching] : []]).then(() => undefined);
  }
  private wantedPlace(): Place | null {
    const folder = this.wanted();
    if (!folder) return this.chosen = null;
    if (this.chosen?.folder !== folder) this.chosen = { folder, place: this.place(async () => { const found = await inspect(folder, this.managedRoot); return found ? [found] : []; }) };
    return this.chosen.place;
  }

  /** Still looking, and nothing that could be used has turned up. */
  get busy(): boolean { return this.pick() === null && (this.searching !== null || [...this.places.values(), ...this.chosen ? [this.chosen.place] : []].some((place) => place.flight !== null)); }
  list(): Installation[] {
    const found = new Map<string, Installation>(), chosen = this.wantedPlace();
    for (const place of [...chosen ? [chosen] : [], ...this.places.values()]) for (const item of place.items) if (!found.has(sameApp(item))) found.set(sameApp(item), item);
    return [...found.values()].slice(0, MAX_FOUND);
  }
  /** The chosen one, or the only sensible find. While the chosen one has not answered yet nothing else takes its place. */
  private pick(): Installation | null {
    const chosen = this.wantedPlace();
    if (chosen && chosen.at === 0) return null;
    if (chosen?.items[0]) return chosen.items[0];
    const list = this.list();
    return list.find((item) => item.python) ?? list[0] ?? null;
  }
  /** What is in use. Waits a moment for a search under way; `thorough`: until it is over, because something is to be started. */
  async installation(thorough = false): Promise<Installation | null> {
    const search = this.search(), chosen = this.wantedPlace();
    if (this.pick()) return this.pick();
    let timer: NodeJS.Timeout | undefined;
    // The chosen folder alone decides while it is there; the other drives matter only when it is not.
    const known = chosen?.flight ? chosen.flight.then(() => this.pick() ? undefined : search) : search;
    await Promise.race([known, ...thorough ? [] : [new Promise<void>((done) => { timer = setTimeout(done, PATIENCE_MS); })]]);
    clearTimeout(timer);
    return this.pick();
  }
  /** Forget the chosen one: it may be another folder now. */
  reset(): void { this.chosen = null; }
}
