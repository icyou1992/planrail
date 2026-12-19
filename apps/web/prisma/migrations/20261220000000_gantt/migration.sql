ALTER TABLE "RunItem" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'task';
ALTER TABLE "RunItem" ADD COLUMN "parentUnitId" TEXT;
ALTER TABLE "RunItem" ADD COLUMN "progress" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "RunItem" ADD COLUMN "baselineStart" TEXT NOT NULL DEFAULT '';
ALTER TABLE "RunItem" ADD COLUMN "baselineDue" TEXT NOT NULL DEFAULT '';
UPDATE "RunItem" SET "baselineStart" = "startDate", "baselineDue" = "dueDate", "progress" = CASE WHEN "done" THEN 100 ELSE 0 END;

ALTER TABLE "ShareLink" ADD COLUMN "showGantt" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ShareLink" ADD COLUMN "showBaseline" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "Dependency" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "runId" TEXT NOT NULL,
    "fromUnitId" TEXT NOT NULL,
    "toUnitId" TEXT NOT NULL,
    "lag" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "Dependency_runId_fkey" FOREIGN KEY ("runId") REFERENCES "Run" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Dependency_runId_fromUnitId_toUnitId_key" ON "Dependency"("runId", "fromUnitId", "toUnitId");

-- 기존 일정은 순서대로 잇는다. 이미 겹쳐 있는 쌍은 잇지 않는다(적용하자마자 일정이 밀리지 않게).
INSERT INTO "Dependency" ("id", "runId", "fromUnitId", "toUnitId", "lag")
SELECT 'm' || lower(hex(randomblob(12))), "runId", "unitId", "nextUnit", CASE WHEN "nextStart" = "dueDate" THEN -1 ELSE 0 END
FROM (
  SELECT "runId", "unitId", "dueDate",
         LEAD("unitId") OVER w AS "nextUnit",
         LEAD("startDate") OVER w AS "nextStart"
  FROM "RunItem" WINDOW w AS (PARTITION BY "runId" ORDER BY "seq")
)
WHERE "nextUnit" IS NOT NULL AND "nextStart" >= "dueDate";
