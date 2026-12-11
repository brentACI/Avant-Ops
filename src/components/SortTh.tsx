import Link from "next/link";
import { sortHref, type Dir } from "@/lib/sort";

/** A table header that orders the list by its column. Click again to reverse. */
export function SortTh({
  label,
  col,
  path,
  params,
  sort,
  num,
  firstDir,
}: {
  label: string;
  col: string;
  path: string;
  params: Record<string, string | string[] | undefined>;
  sort: { key: string | null; dir: Dir };
  num?: boolean;
  firstDir?: Dir;
}) {
  const active = sort.key === col;
  return (
    <th className={`${num ? "num " : ""}sortable${active ? " sorted" : ""}`} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
      <Link href={sortHref(path, params, col, sort, firstDir ?? (num ? "desc" : "asc"))}>
        {label}
        <span className="sort-arrow">{active ? (sort.dir === "asc" ? " ▲" : " ▼") : " ↕"}</span>
      </Link>
    </th>
  );
}
