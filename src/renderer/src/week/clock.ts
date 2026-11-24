import { useEffect, useState } from "react";
import { localMinutes, localToday } from "../../../shared/calendar";

function read() {
  const now = new Date();
  return { today: localToday(now), minutes: localMinutes(now) };
}

/**
 * Today's date and the minutes since midnight, read together and kept current each minute, so
 * after midnight the now-line moves to the new today's column.
 */
export function useClock() {
  const [clock, setClock] = useState(read);
  useEffect(() => {
    const timer = setInterval(() => setClock(read()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return clock;
}
