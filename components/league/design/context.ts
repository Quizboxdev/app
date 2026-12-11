"use client";

import { createContext, useContext } from "react";

// True only inside a League page while flags.league_design_v1 is on. Kept apart from the page wrapper so that
// components (and their tests) can read it without loading fonts or styles.
export const LeagueDesignContext = createContext(false);
export const useLeagueDesign = () => useContext(LeagueDesignContext);
