"use client";

import { useState } from "react";
import {
  addSessionAction,
  createCourseAction,
  deleteCourseAction,
  deleteSessionAction,
  removeClassSkipAction,
} from "@/app/actions/setup";
import {
  buttonClass,
  ErrorText,
  field,
  inputClass,
  optionalText,
  useAction,
} from "@/components/use-action";
import { WEEKDAY_CHARS, weekdayOf } from "@/lib/time";
import type { Course, SessionWithSkips } from "@/server/planner/courses";

type CourseWithSessions = Course & { sessions: SessionWithSkips[] };

/** `2026-11-20` as `11/20（五）`. */
function skipLabel(date: string): string {
  const day = WEEKDAY_CHARS[weekdayOf(date) - 1];
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8))}（${day}）`;
}

function SessionRow({ session }: { session: SessionWithSkips }) {
  const { error, run, pending } = useAction();
  return (
    <li className="flex flex-col gap-1 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span>
          週{WEEKDAY_CHARS[session.weekday - 1]} {session.startTime}–
          {session.endTime}
          {session.location ? `　${session.location}` : ""}
        </span>
        <button
          type="button"
          className={buttonClass}
          disabled={pending}
          onClick={() => run(() => deleteSessionAction(session.id))}
        >
          刪除
        </button>
        <ErrorText error={error} />
      </div>
      {session.skips.length > 0 && (
        <ul className="ml-4 flex flex-col gap-1">
          {session.skips.map((date) => (
            <li key={date} className="flex items-center gap-2">
              <span>{`${skipLabel(date)}停課`}</span>
              <button
                type="button"
                className={buttonClass}
                disabled={pending}
                onClick={() =>
                  run(() =>
                    removeClassSkipAction({ sessionId: session.id, date }),
                  )
                }
              >
                恢復
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function SessionForm({ courseId }: { courseId: string }) {
  const { error, pending, submit } = useAction();
  return (
    <form
      method="post"
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) =>
        submit(e, (data) =>
          addSessionAction({
            courseId,
            weekday: Number(field(data, "weekday")),
            startTime: field(data, "startTime"),
            endTime: field(data, "endTime"),
            location: optionalText(data, "location"),
          }),
        )
      }
    >
      <label className="text-sm">
        星期
        <select name="weekday" className={`${inputClass} ml-1`}>
          {WEEKDAY_CHARS.map((label, i) => (
            <option key={label} value={i + 1}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        開始
        <input
          name="startTime"
          type="time"
          defaultValue="09:00"
          className={`${inputClass} ml-1`}
        />
      </label>
      <label className="text-sm">
        結束
        <input
          name="endTime"
          type="time"
          defaultValue="10:00"
          className={`${inputClass} ml-1`}
        />
      </label>
      <label className="text-sm">
        地點
        <input
          name="location"
          maxLength={40}
          className={`${inputClass} ml-1 w-28`}
        />
      </label>
      <button type="submit" className={buttonClass} disabled={pending}>
        新增上課時間
      </button>
      <ErrorText error={error} />
    </form>
  );
}

function CourseCard({ course }: { course: CourseWithSessions }) {
  const { error, run, pending } = useAction();
  const [confirming, setConfirming] = useState(false);
  return (
    <li className="flex flex-col gap-2 rounded border border-zinc-300 p-3 dark:border-zinc-700">
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className="inline-block size-3 rounded-full"
          style={{ backgroundColor: course.color }}
        />
        <strong>{course.name}</strong>
        {confirming ? (
          <>
            <span className="text-sm">
              {`確定刪除「${course.name}」及其上課時間？`}
            </span>
            <button
              type="button"
              className={buttonClass}
              disabled={pending}
              onClick={() => {
                setConfirming(false);
                run(() => deleteCourseAction(course.id));
              }}
            >
              刪除
            </button>
            <button
              type="button"
              className={buttonClass}
              onClick={() => setConfirming(false)}
            >
              取消
            </button>
          </>
        ) : (
          <button
            type="button"
            className={buttonClass}
            disabled={pending}
            onClick={() => setConfirming(true)}
          >
            刪除課程
          </button>
        )}
        <ErrorText error={error} />
      </div>
      <ul className="flex flex-col gap-1">
        {course.sessions.map((s) => (
          <SessionRow key={s.id} session={s} />
        ))}
      </ul>
      <SessionForm courseId={course.id} />
    </li>
  );
}

export function CourseForm({ courses }: { courses: CourseWithSessions[] }) {
  const { error, pending, submit } = useAction();
  return (
    <div className="flex flex-col gap-3">
      <form
        method="post"
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) =>
          submit(e, (data) =>
            createCourseAction({
              name: field(data, "name"),
              color: field(data, "color"),
            }),
          )
        }
      >
        <label className="text-sm">
          課程名稱
          <input name="name" maxLength={40} className={`${inputClass} ml-1`} />
        </label>
        <label className="text-sm">
          顏色
          <input
            name="color"
            type="color"
            defaultValue="#3b82f6"
            className="ml-1 h-8 w-10 align-middle"
          />
        </label>
        <button type="submit" className={buttonClass} disabled={pending}>
          新增課程
        </button>
        <ErrorText error={error} />
      </form>
      <ul className="flex flex-col gap-3">
        {courses.map((c) => (
          <CourseCard key={c.id} course={c} />
        ))}
      </ul>
    </div>
  );
}
