"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { Result } from "./actions";

/** 확인 창을 거치는 삭제 버튼. 끝나면 to 로 가거나 화면을 새로 읽는다. */
export function DeleteButton({ action, id, confirm, label, to, errorText }: { action: (id: string) => Promise<Result>; id: string; confirm: string; label: string; to?: string; errorText: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  return (
    <>
      <button
        type="button"
        className="link danger"
        disabled={pending}
        onClick={() => {
          if (!window.confirm(confirm)) return;
          start(async () => {
            const res = await action(id);
            setFailed(!res.ok);
            if (res.ok && to) router.push(to);
          });
        }}
      >
        {label}
      </button>
      {failed && <span role="alert" className="error">{errorText}</span>}
    </>
  );
}
