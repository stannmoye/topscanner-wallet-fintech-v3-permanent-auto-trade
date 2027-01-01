import { describe, expect, it, vi } from "vitest";
import { executeCompatibleMigrationSql } from "./mysql-compatible-migration-sql.mjs";

function createConnection({ columns = [], indexes = [], tables = ["example_table"] } = {}) {
  const queries = [];
  const executions = [];
  return {
    queries,
    executions,
    async execute(sql, params) {
      executions.push({ sql, params });
      if (sql.includes("information_schema.columns")) {
        return [columns.includes(params[1]) ? [{ present: 1 }] : [], []];
      }
      if (sql.includes("information_schema.statistics")) {
        return [indexes.includes(params[1]) ? [{ present: 1 }] : [], []];
      }
      if (sql.includes("information_schema.tables")) {
        return [tables.includes(params[0]) ? [{ present: 1 }] : [], []];
      }
      throw new Error("Unexpected metadata query: " + sql);
    },
    async query(sql) {
      queries.push(sql);
      return [[], []];
    },
  };
}

describe("executeCompatibleMigrationSql", () => {
  it("skips an existing column while preserving mixed ALTER clauses and commas in literals", async () => {
    const connection = createConnection({ columns: ["existing_column"] });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    try {
      await executeCompatibleMigrationSql(
        connection,
        "ALTER TABLE `example_table` ADD COLUMN IF NOT EXISTS `existing_column` INT, ADD COLUMN IF NOT EXISTS `new_column` VARCHAR(30) DEFAULT 'a,b', ADD COLUMN `regular_column` INT;",
      );
    } finally {
      log.mockRestore();
    }

    expect(connection.executions).toHaveLength(2);
    expect(connection.queries).toEqual([
      "ALTER TABLE `example_table` ADD COLUMN `new_column` VARCHAR(30) DEFAULT 'a,b', ADD COLUMN `regular_column` INT",
    ]);
  });

  it("normalizes whitespace before parsing idempotent ALTER clauses", async () => {
    const connection = createConnection();
    await executeCompatibleMigrationSql(
      connection,
      "ALTER TABLE `example_table` ADD COLUMN IF NOT EXISTS `new_column` INT",
    );
    expect(connection.queries).toEqual([
      "ALTER TABLE `example_table` ADD COLUMN `new_column` INT",
    ]);
  });

  it("creates a missing unique index and skips an existing index", async () => {
    const connection = createConnection({ indexes: ["idx_existing"] });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    try {
      await executeCompatibleMigrationSql(
        connection,
        "CREATE INDEX IF NOT EXISTS `idx_existing` ON `example_table` (`one`);\nCREATE UNIQUE INDEX IF NOT EXISTS `idx_new` ON `example_table` (`one`, `two`);",
      );
    } finally {
      log.mockRestore();
    }

    expect(connection.executions).toHaveLength(2);
    expect(connection.queries).toEqual([
      "CREATE UNIQUE INDEX `idx_new` ON `example_table` (`one`, `two`)",
    ]);
  });

  it("splits statements without splitting semicolons inside strings and strips leading comments", async () => {
    const connection = createConnection();

    await executeCompatibleMigrationSql(
      connection,
      "-- first statement comment\nSELECT 'left;right' AS value; /* second comment; still a comment */ SELECT 2;",
    );

    expect(connection.queries).toEqual([
      "SELECT 'left;right' AS value",
      "SELECT 2",
    ]);
  });

  it("skips a column rename that is already reflected in the schema", async () => {
    const connection = createConnection({ columns: ["new_column"] });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    try {
      await executeCompatibleMigrationSql(
        connection,
        "ALTER TABLE \`example_table\` CHANGE COLUMN \`old_column\` \`new_column\` INT;",
      );
    } finally {
      log.mockRestore();
    }

    expect(connection.queries).toEqual([]);
    expect(connection.executions.map(item => item.params[1])).toEqual(["old_column", "new_column"]);
  });

  it("applies a column rename when only the source column exists", async () => {
    const connection = createConnection({ columns: ["old_column"] });

    await executeCompatibleMigrationSql(
      connection,
      "ALTER TABLE \`example_table\` CHANGE COLUMN \`old_column\` \`new_column\` INT;",
    );

    expect(connection.queries).toEqual([
      "ALTER TABLE \`example_table\` CHANGE COLUMN \`old_column\` \`new_column\` INT",
    ]);
  });

  it("fails closed when both columns in a rename are missing", async () => {
    const connection = createConnection();

    await expect(executeCompatibleMigrationSql(
      connection,
      "ALTER TABLE \`example_table\` CHANGE COLUMN \`old_column\` \`new_column\` INT;",
    )).rejects.toMatchObject({ code: "MIGRATION_RENAME_COLUMNS_MISSING" });

    expect(connection.queries).toEqual([]);
  });

  it("fails closed when both columns in a rename exist", async () => {
    const connection = createConnection({ columns: ["old_column", "new_column"] });

    await expect(executeCompatibleMigrationSql(
      connection,
      "ALTER TABLE \`example_table\` CHANGE COLUMN \`old_column\` \`new_column\` INT;",
    )).rejects.toMatchObject({ code: "MIGRATION_RENAME_COLUMNS_CONFLICT" });

    expect(connection.queries).toEqual([]);
  });

  it("reports safe migration statement labels without exposing SQL literal values", async () => {
    const connection = createConnection();
    const statements = [];

    await executeCompatibleMigrationSql(
      connection,
      "ALTER TABLE \`example_table\` ADD COLUMN \`new_column\` INT; UPDATE \`example_table\` SET \`value\`='private-value';",
      { onStatement: (statement) => statements.push(statement) },
    );

    expect(statements).toEqual([
      { index: 1, label: "ALTER TABLE example_table" },
      { index: 2, label: "UPDATE example_table" },
    ]);
    expect(JSON.stringify(statements)).not.toContain("private-value");
  });

  it("passes ordinary SQL through unchanged apart from surrounding whitespace", async () => {
    const connection = createConnection();

    await executeCompatibleMigrationSql(connection, "\n  UPDATE `example_table` SET `value`=1; \n");

    expect(connection.queries).toEqual(["UPDATE `example_table` SET `value`=1"]);
  });

  it("skips an ALTER on a table the main chain retired when skipMissingTables is enabled", async () => {
    const connection = createConnection({ tables: [] });
    const skipped = [];

    await executeCompatibleMigrationSql(
      connection,
      "ALTER TABLE `retired_table` MODIFY COLUMN `amountMinor` BIGINT NOT NULL;",
      { skipMissingTables: true, onSkip: (info) => skipped.push(info) },
    );

    expect(connection.queries).toEqual([]);
    expect(skipped).toEqual([{ label: "ALTER TABLE retired_table" }]);
  });

  it("still applies an ALTER when the table exists and skipMissingTables is enabled", async () => {
    const connection = createConnection({ tables: ["example_table"] });

    await executeCompatibleMigrationSql(
      connection,
      "ALTER TABLE `example_table` MODIFY COLUMN `amountMinor` BIGINT NOT NULL;",
      { skipMissingTables: true },
    );

    expect(connection.queries).toEqual([
      "ALTER TABLE `example_table` MODIFY COLUMN `amountMinor` BIGINT NOT NULL",
    ]);
  });

  it("skips a CREATE INDEX on a retired table when skipMissingTables is enabled", async () => {
    const connection = createConnection({ tables: [] });
    const skipped = [];

    await executeCompatibleMigrationSql(
      connection,
      "CREATE INDEX IF NOT EXISTS `idx_retired` ON `retired_table` (`one`);",
      { skipMissingTables: true, onSkip: (info) => skipped.push(info) },
    );

    expect(connection.queries).toEqual([]);
    expect(skipped).toEqual([{ label: "CREATE INDEX ON retired_table" }]);
  });

  it("keeps the strict default so the main chain still surfaces a missing table", async () => {
    const connection = createConnection({ tables: [] });

    await executeCompatibleMigrationSql(
      connection,
      "ALTER TABLE `retired_table` MODIFY COLUMN `amountMinor` BIGINT NOT NULL;",
    );

    // Without the opt-in, the statement is passed through and MySQL raises
    // ER_NO_SUCH_TABLE: the main chain must fail loudly rather than skip.
    expect(connection.queries).toEqual([
      "ALTER TABLE `retired_table` MODIFY COLUMN `amountMinor` BIGINT NOT NULL",
    ]);
    expect(connection.executions.some((item) => item.sql.includes("information_schema.tables"))).toBe(false);
  });

  it("skips an ADD of a retired column while applying the remaining clauses", async () => {
    const connection = createConnection({ tables: ["example_table"] });
    const skipped = [];

    await executeCompatibleMigrationSql(
      connection,
      "ALTER TABLE `example_table` ADD COLUMN IF NOT EXISTS `retired_column` INT, ADD COLUMN IF NOT EXISTS `kept_column` INT;",
      { skipColumns: new Set(["example_table.retired_column"]), onSkip: (info) => skipped.push(info) },
    );

    expect(connection.queries).toEqual([
      "ALTER TABLE `example_table` ADD COLUMN `kept_column` INT",
    ]);
    expect(skipped).toEqual([{ label: "ALTER TABLE example_table.retired_column" }]);
  });

  it("skips a MODIFY of a retired column without touching the table", async () => {
    const connection = createConnection({ tables: ["example_table"] });
    const skipped = [];

    await executeCompatibleMigrationSql(
      connection,
      "ALTER TABLE `example_table` MODIFY COLUMN `retired_column` BIGINT NOT NULL;",
      { skipColumns: new Set(["example_table.retired_column"]), onSkip: (info) => skipped.push(info) },
    );

    expect(connection.queries).toEqual([]);
    expect(skipped).toEqual([{ label: "ALTER TABLE example_table.retired_column" }]);
  });

  it("applies every clause when skipColumns is not supplied", async () => {
    const connection = createConnection({ tables: ["example_table"] });

    await executeCompatibleMigrationSql(
      connection,
      "ALTER TABLE `example_table` ADD COLUMN IF NOT EXISTS `retired_column` INT, ADD COLUMN IF NOT EXISTS `kept_column` INT;",
    );

    expect(connection.queries).toEqual([
      "ALTER TABLE `example_table` ADD COLUMN `retired_column` INT, ADD COLUMN `kept_column` INT",
    ]);
  });
});
