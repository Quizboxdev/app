"use client";

import { createContext, useContext } from "react";
import { useWorkspace } from "@/lib/core/useWorkspace";
import { DEFAULT_FLAGS, type FlagMap } from "@/lib/core/config";
import type { UserContext } from "@/lib/types";

type Workspace = ReturnType<typeof useWorkspace>;
const WorkspaceContext = createContext<Workspace | null>(null);
const UserContextValue = createContext<UserContext | null>(null);

// Mounted once inside the authenticated AppShell. It renders no UI and fails soft: until the core-platform
// migration is applied, qb_my_roles errors, `error` is set, and existing role gating in AppShell is unaffected.
export default function WorkspaceProvider({ children, userContext }: { children: React.ReactNode; userContext: UserContext }) {
  return <UserContextValue.Provider value={userContext}>
    <WorkspaceContext.Provider value={useWorkspace()}>{children}</WorkspaceContext.Provider>
  </UserContextValue.Provider>;
}

export function useUserContext(): UserContext {
  const value = useContext(UserContextValue);
  if (!value) throw new Error("useUserContext must be used inside AppShell");
  return value;
}

export function useWorkspaceContext(): Workspace {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("useWorkspaceContext must be used inside AppShell");
  return value;
}

// Flags for presentation components that may also render outside AppShell (tests, static markup): outside the provider every
// flag is at its fail-closed default, so the existing UI shows.
export function useWorkspaceFlags(): FlagMap {
  return useContext(WorkspaceContext)?.flags ?? DEFAULT_FLAGS;
}
