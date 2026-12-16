import { DEMO_OPERATION, executeDemoOperation } from "./demo-operation.js";
import { DOCTOR_OPERATION, executeDoctorOperation } from "./doctor-operation.js";
import { executeHealOperation, HEAL_OPERATION } from "./heal-operation.js";
import { executeInitOperation, INIT_OPERATION } from "./init-operation.js";
import { executeQuantumOperation, QUANTUM_OPERATION } from "./quantum-operation.js";
import {
  executeReplacementValidationOperation,
  REPLACEMENT_VALIDATION_OPERATION,
} from "./replacement-validation-operation.js";
import { executeSurfApplyOperation, SURF_APPLY_OPERATION } from "./surf-apply-operation.js";
import { executeSurfExploreOperation, SURF_EXPLORE_OPERATION } from "./surf-explore-operation.js";
import { executeSurfFlowOperation, SURF_FLOW_OPERATION } from "./surf-flow-operation.js";
import { executeSurfPlanOperation, SURF_PLAN_OPERATION } from "./surf-plan-operation.js";
import { executeTestOperation, TEST_OPERATION } from "./test-operation.js";
import type {
  CliCommand,
  CliOperationInputUnion,
  CliOperationResult,
  CliRoute,
  CliRouteManifestEntry,
  OperationDefinition,
  OperationStatus,
  SurfAction,
} from "./types.js";

export const CLI_OPERATION_REGISTRY = {
  test: TEST_OPERATION,
  doctor: DOCTOR_OPERATION,
  demo: DEMO_OPERATION,
  init: INIT_OPERATION,
  "surf.explore": SURF_EXPLORE_OPERATION,
  "surf.plan": SURF_PLAN_OPERATION,
  "surf.apply": SURF_APPLY_OPERATION,
  "surf.flow": SURF_FLOW_OPERATION,
  quantum: QUANTUM_OPERATION,
  heal: HEAL_OPERATION,
  "replacement-validation": REPLACEMENT_VALIDATION_OPERATION,
} as const;

export const CLI_ROUTE_MANIFEST = [
  {
    command: "challenge",
    status: "implemented",
    description: "Offline assertion checks against pinned browser witnesses only",
  },
  {
    command: "contrast",
    status: "implemented",
    description: "Offline comparison of pinned browser witnesses only",
  },
  {
    command: "witness",
    status: "implemented",
    description: "Offline browser witness only, not a run operation",
  },
  {
    command: "explain",
    status: "implemented",
    description: "Historical saved test result only, not a run operation",
  },
  {
    command: "plan",
    status: "implemented",
    description: "Static test planning, not a run operation",
  },
  {
    command: "inspect",
    status: "implemented",
    description: "Bounded local project hints, not a run operation",
  },
  {
    command: "capabilities",
    status: "implemented",
    description: "Static capability discovery, not a run operation",
  },
  {
    command: "test",
    status: "implemented",
    operationId: "test",
    description: TEST_OPERATION.description,
  },
  {
    command: "doctor",
    status: "implemented",
    operationId: "doctor",
    description: DOCTOR_OPERATION.description,
  },
  {
    command: "demo",
    status: "implemented",
    operationId: "demo",
    description: DEMO_OPERATION.description,
  },
  {
    command: "init",
    status: "implemented",
    operationId: "init",
    description: INIT_OPERATION.description,
  },
  {
    command: "surf",
    status: "implemented",
    description: "Command group for surf-backed browser operations",
  },
  {
    command: "surf",
    action: "explore",
    status: "implemented",
    operationId: "surf.explore",
    description: SURF_EXPLORE_OPERATION.description,
  },
  {
    command: "surf",
    action: "plan",
    status: "implemented",
    operationId: "surf.plan",
    description: SURF_PLAN_OPERATION.description,
  },
  {
    command: "surf",
    action: "apply",
    status: "implemented",
    operationId: "surf.apply",
    description: SURF_APPLY_OPERATION.description,
  },
  {
    command: "surf",
    action: "flow",
    status: "implemented",
    operationId: "surf.flow",
    description: SURF_FLOW_OPERATION.description,
  },
  {
    command: "surf",
    action: "assert",
    status: "unsupported",
    description: "Registered surf action that currently fails clearly",
  },
  {
    command: "surf",
    action: "compare",
    status: "unsupported",
    description: "Registered surf action that currently fails clearly",
  },
  {
    command: "surf",
    action: "replay",
    status: "unsupported",
    description: "Registered surf action that currently fails clearly",
  },
  {
    command: "quantum",
    status: "implemented",
    operationId: "quantum",
    description: QUANTUM_OPERATION.description,
  },
  {
    command: "heal",
    status: "implemented",
    operationId: "heal",
    description: HEAL_OPERATION.description,
  },
  {
    command: "replacement-validation",
    status: "implemented",
    operationId: "replacement-validation",
    description: REPLACEMENT_VALIDATION_OPERATION.description,
  },
  {
    command: "predict",
    status: "unsupported",
    description: "Registered command that currently fails clearly",
  },
  {
    command: "visualize",
    status: "unsupported",
    description: "Registered command that currently fails clearly",
  },
  {
    command: "report",
    status: "unsupported",
    description: "Registered command that currently fails clearly",
  },
] as const satisfies readonly CliRouteManifestEntry[];

export function resolveCliRoute(route: CliRoute): CliRouteManifestEntry | undefined {
  const routeAction = "action" in route ? route.action : undefined;

  for (const entry of CLI_ROUTE_MANIFEST) {
    const entryAction = "action" in entry ? entry.action : undefined;
    if (entry.command === route.command && entryAction === routeAction) {
      return entry;
    }
  }

  return undefined;
}

export function getCliCommandStatus(command: CliCommand): OperationStatus | undefined {
  for (const entry of CLI_ROUTE_MANIFEST) {
    if (entry.command === command && !("action" in entry)) {
      return entry.status;
    }
  }

  return undefined;
}

export function getSurfActionStatus(action: SurfAction): OperationStatus | undefined {
  for (const entry of CLI_ROUTE_MANIFEST) {
    if (entry.command === "surf" && "action" in entry && entry.action === action) {
      return entry.status;
    }
  }

  return undefined;
}

export type RegisteredOperation = OperationDefinition<CliOperationInputUnion, CliOperationResult>;

export {
  executeDemoOperation,
  executeDoctorOperation,
  executeHealOperation,
  executeInitOperation,
  executeQuantumOperation,
  executeReplacementValidationOperation,
  executeSurfApplyOperation,
  executeSurfExploreOperation,
  executeSurfFlowOperation,
  executeSurfPlanOperation,
  executeTestOperation,
};
