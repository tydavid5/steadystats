// Capacity table generator. Every number in DISTRIBUTION.md comes
// from here so assumptions can be challenged and recomputed.
// Usage: node scripts/capacity.mjs
import { capacityModel, cloudflareMonthlyCost, maxUsersForBudget } from "../src/scale.js";

const base = {
  viewsPerUserPerDay: 20,
  activeFraction: 1,
  variantsPerUser: 1,
  costPerRefresh: 1,
  peakFactor: 3,
  cdnHitRate: 0.99,
};

function row(label, model) {
  console.log(
    [
      label.padEnd(34),
      `views/day ${String(model.viewsPerDay).padStart(9)}`,
      `refresh/day ${String(model.refreshesPerDay).padStart(8)}`,
      `points/hr avg ${String(model.pointsPerHourAvg).padStart(6)}`,
      `peak ${String(model.pointsPerHourPeak).padStart(6)}`,
      `origin/day ${String(model.originRequestsPerDay).padStart(8)}`,
      `kv writes/day ${String(model.kvWritesPerDay).padStart(8)}`,
      `GB/mo ${model.bandwidthGbPerMonth}`,
    ].join("  "),
  );
}

console.log("Base assumptions:", JSON.stringify(base));
console.log("");
for (const users of [1000, 10000, 100000]) {
  for (const [freshHours, edgeLocations] of [[6, 1], [24, 1], [24, 5], [24, 20], [72, 1]]) {
    row(
      `${users} users fresh ${freshHours}h loc ${edgeLocations}`,
      capacityModel({ ...base, users, freshHours, edgeLocations }),
    );
  }
  console.log("");
}

console.log("Max users inside 3500 points/hour reserve, peak factor 3, cost 1:");
for (const freshHours of [6, 12, 24, 72]) {
  for (const edgeLocations of [1, 5, 20]) {
    console.log(
      `  fresh ${freshHours}h loc ${edgeLocations}: ${maxUsersForBudget({ freshHours, edgeLocations })} users`,
    );
  }
}
console.log("");
console.log("Sensitivity, 10000 users fresh 24h loc 5, cost per refresh:");
for (const costPerRefresh of [1, 2, 5]) {
  const model = capacityModel({ ...base, users: 10000, freshHours: 24, edgeLocations: 5, costPerRefresh });
  console.log(`  cost ${costPerRefresh}: peak ${model.pointsPerHourPeak} points/hour`);
}
console.log("");
console.log("Cloudflare Paid monthly cost estimate, 2 ms CPU per worker request:");
for (const users of [1000, 10000, 100000]) {
  const model = capacityModel({ ...base, users, freshHours: 24, edgeLocations: 1 });
  const workerEveryView = cloudflareMonthlyCost({
    workerRequestsPerMonth: model.viewsPerMonth,
    kvReadsPerMonth: model.kvReadsPerDay * 30,
    kvWritesPerMonth: model.kvWritesPerDay * 30,
  });
  const workerOriginOnly = cloudflareMonthlyCost({
    workerRequestsPerMonth: model.originRequestsPerDay * 30,
    kvReadsPerMonth: model.kvReadsPerDay * 30,
    kvWritesPerMonth: model.kvWritesPerDay * 30,
  });
  console.log(
    `  ${users} users: worker on every view $${workerEveryView}/mo, worker on origin only $${workerOriginOnly}/mo`,
  );
}
