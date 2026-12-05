import { describe, expect, it } from "vitest";
import {
  EDIT_CONTENT_DB_ENTITY,
  EDIT_CONTENT_UI_ENTITY,
  clampEditContentLimit,
  resolveEditContentEntities,
} from "./editContentHistory";

describe("Edit Content unified history — pure helpers", () => {
  it("covers both menus by default and one menu when asked", () => {
    expect(resolveEditContentEntities()).toEqual([EDIT_CONTENT_UI_ENTITY, EDIT_CONTENT_DB_ENTITY]);
    expect(resolveEditContentEntities("ui")).toEqual([EDIT_CONTENT_UI_ENTITY]);
    expect(resolveEditContentEntities("database")).toEqual([EDIT_CONTENT_DB_ENTITY]);
  });

  it("clamps the requested page size into a bounded range", () => {
    expect(clampEditContentLimit()).toBe(100);
    expect(clampEditContentLimit(Number.NaN)).toBe(100);
    expect(clampEditContentLimit(0)).toBe(1);
    expect(clampEditContentLimit(1)).toBe(1);
    expect(clampEditContentLimit(50)).toBe(50);
    expect(clampEditContentLimit(500)).toBe(200);
    expect(clampEditContentLimit(12.9)).toBe(12);
  });
});
