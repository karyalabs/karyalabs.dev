// The gpui-icons set the prebuild wrote to public/icons.json.
import { existsSync, readFileSync } from "node:fs"
import { pathToFileURL } from "node:url"

/** [name, Rust variant, search words, SVG shapes] */
export type Icon = [name: string, rust: string, words: string, shapes: string]
const file = new URL("public/icons.json", pathToFileURL(`${process.cwd()}/`))
export const icons: Icon[] = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : []
const byName = new Map(icons.map((i) => [i[0], i]))
export const pick = (names: string[]) => names.map((n) => byName.get(n)).filter((i): i is Icon => Boolean(i))
