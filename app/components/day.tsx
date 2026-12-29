import { useRef, useState } from "react";
import { isDate } from "../../worker/domain/dates.js";
import { getDayLoad } from "../server/requests";

/** What a collection day already holds, as a date field's hint. It follows the date as she changes it. */
export function useDayHint(initial: string | undefined) {
  const [hint, setHint] = useState(initial);
  const asked = useRef(0);
  async function look(date: string) {
    const n = ++asked.current;
    if (!isDate(date)) {
      setHint(undefined);
      return;
    }
    try {
      const day = await getDayLoad({ data: { date } });
      if (n === asked.current) setHint(day.hint);
    } catch {
      if (n === asked.current) setHint(undefined);
    }
  }
  return { hint, check: (date: string) => void look(date) };
}
