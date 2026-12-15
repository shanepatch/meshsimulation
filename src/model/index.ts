/**
 * Headless entry point for the Maritime Mesh Planner model (SPEC §12).
 * Pure TypeScript, SI units, no DOM: safe to import from Node.
 *
 * `propagation` is the core copied from the UAS Range Planner (see propagation/SOURCE.md).
 * Later milestones add sea effects, PHY rate, mesh, satellite and optimiser modules here.
 */
export * as propagation from './propagation';
export * as sea from './sea';
export * as link from './link';
export * as phy from './phy';
export * as links from './links';
export * as mesh from './mesh';
