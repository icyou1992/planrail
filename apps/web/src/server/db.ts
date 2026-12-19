import { PrismaClient } from "@prisma/client";

export type Db = PrismaClient;

const holder = globalThis as unknown as { __planrailDb?: PrismaClient };

/** 앱 전체가 쓰는 연결 하나. 개발 서버의 핫 리로드에서 연결이 불어나지 않게 전역에 둔다. */
export const db: Db = holder.__planrailDb ?? (holder.__planrailDb = new PrismaClient());
