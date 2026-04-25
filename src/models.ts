export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutEntry {
  rect: Rect;
  maximizeHorizontally: boolean;
  maximizeVertically: boolean;
  workspace: number;
  monitor: number;
}

export type Layout = Record<string, LayoutEntry>;

export interface NamedLayout {
  updatedAt: string;
  apps: Layout;
}

export interface EnvironmentEntry {
  label: string;
  defaultLayout: string | null;
  layouts: Record<string, NamedLayout>;
}

export interface LayoutStore {
  version: number;
  environments: Record<string, EnvironmentEntry>;
}
