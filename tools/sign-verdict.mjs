// Only the protected host runner creates these reports. Replay containers receive no credentials.
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto"
import { readFileSync } from "node:fs"
import { pathToFileURL } from "node:url"

const digest = (value) => createHash("sha256").update(value).digest("hex")
const contentTypes = new Set([
  "application/json",
  "text/plain",
  "text/csv",
  "image/png",
  "image/svg+xml",
  "application/geo+json",
  "application/octet-stream",
])
function canonical(value) {
  if (!value || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]"
  return (
    "{" +
    Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort()
      .map((k) => JSON.stringify(k) + ":" + canonical(value[k]))
      .join(",") +
    "}"
  )
}

export function signVerdict({ job, verdict, gitSha, gitAuthor, commitSha }, pem) {
  const sha = (digest) => typeof digest === "string" && /^[a-f0-9]{64}$/.test(digest)
  if (
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(gitSha) ||
    !sha(gitAuthor) ||
    (commitSha !== undefined && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commitSha)) ||
    (job.toolsSha != null && !sha(job.toolsSha)) ||
    (job.toolsSha == null &&
      (job.entry.run?.checker || verdict.verifyMode !== "full" || !verdict.runtime?.cmd?.length)) ||
    (job.toolsSha ?? null) !== (job.entry.toolsSha ?? null) ||
    !["full", "certificate"].includes(verdict.verifyMode) ||
    !["pass", "fail", "contested", "inconclusive"].includes(verdict.outcome) ||
    typeof verdict.summary !== "string" ||
    !verdict.summary.length ||
    verdict.summary.length > 4096 ||
    (verdict.measuredChecked !== undefined &&
      !(Number.isSafeInteger(verdict.measuredChecked) && verdict.measuredChecked >= 0)) ||
    (verdict.artifactSha256 !== undefined && !sha(verdict.artifactSha256)) ||
    (verdict.outputHashes !== undefined &&
      !(
        Array.isArray(verdict.outputHashes) &&
        verdict.outputHashes.length <= 64 &&
        verdict.outputHashes.every(sha)
      )) ||
    (verdict.attestedRefutes !== undefined &&
      !(
        Array.isArray(verdict.attestedRefutes) &&
        verdict.attestedRefutes.length <= 64 &&
        verdict.attestedRefutes.every((v) => typeof v === "string" && v.length <= 1024)
      ))
  )
    throw new Error("Invalid replay verdict")
  const meta = {
    ...(commitSha && { commitSha }),
    gitAuthor,
    mode: verdict.verifyMode,
    jobSha256: digest(canonical(job)),
  }
  for (const field of [
    "summary",
    "measuredChecked",
    "runtime",
    "target",
    "partitionKey",
    "artifactSha256",
    "artifactContentType",
    "outputHashes",
    "outputFiles",
    "exitCode",
    "stderrTail",
    "timedOut",
    "outputTruncated",
    "checkerOutcome",
    "attestedRefutes",
  ])
    if (verdict[field] !== undefined) meta[field] = verdict[field]
  const artifacts = verdict.artifacts
  if (artifacts !== undefined) {
    if (
      !Array.isArray(artifacts) ||
      artifacts.length > 8 ||
      artifacts.length !== meta.outputFiles?.length
    )
      throw new Error("Invalid output manifest")
    let total = 0
    const paths = new Set()
    for (const [index, file] of artifacts.entries()) {
      const signed = meta.outputFiles[index]
      const bytes = Buffer.from(file.base64, "base64")
      total += bytes.length
      if (
        !contentTypes.has(file.contentType) ||
        paths.has(file.path) ||
        signed.path !== file.path ||
        signed.sha256 !== file.sha256 ||
        signed.contentType !== file.contentType ||
        signed.bytes !== bytes.length ||
        bytes.length > 256 * 1024 ||
        total > 1024 * 1024 ||
        bytes.toString("base64") !== file.base64 ||
        digest(bytes) !== file.sha256
      )
        throw new Error("Invalid replay attachment")
      paths.add(file.path)
    }
    meta.attachedOutputs = true
  }
  const fields = {
    nodeId: job.entry.id,
    gitSha,
    checkKind: job.toolsSha == null ? "repro_run" : "tools_verify",
    outcome: verdict.outcome,
    inputHashes: job.inputs.map((i) => i.lock.sha256),
    checkerSha: job.toolsSha ?? null,
    toolsSha: job.toolsSha ?? null,
    actorHandle: null,
    provider: null,
    model: null,
    createdAt: new Date().toISOString(),
    meta,
  }
  const id = digest(canonical(fields))
  const record = { ...fields, id, receiptUri: `r2://westmarch-open-data/receipts/${id}.json` }
  const key = createPrivateKey(pem.replaceAll("\\n", "\n"))
  if (key.asymmetricKeyType !== "ed25519") throw new Error("Expected an Ed25519 verifier key")
  const type = verdict.artifactContentType ?? "application/json"
  if (!contentTypes.has(type)) throw new Error("Unsupported artifactContentType")
  let artifactBase64
  if (verdict.artifactBase64 !== undefined) {
    if (typeof verdict.artifactBase64 !== "string" || typeof verdict.artifactSha256 !== "string")
      throw new Error("artifactBase64 requires artifactSha256")
    const bytes = Buffer.from(verdict.artifactBase64, "base64")
    if (!bytes.length || bytes.length > 256 * 1024 || digest(bytes) !== verdict.artifactSha256)
      throw new Error("artifactBase64 exceeds 256 KiB or mismatches artifactSha256")
    if (type === "application/json") JSON.parse(bytes.toString("utf8"))
    if (verdict.artifactBase64.length > 350_000) throw new Error("Encoded artifact exceeds limit")
    artifactBase64 = verdict.artifactBase64
  }
  return {
    record,
    publicKey: createPublicKey(key).export({ type: "spki", format: "der" }).toString("base64"),
    signature: sign(null, Buffer.from(canonical(record)), key).toString("hex"),
    ...(artifacts && { artifacts }),
    ...(artifactBase64 !== undefined && { artifactBase64 }),
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = JSON.parse(readFileSync(process.argv[2], "utf8"))
  console.log(JSON.stringify(signVerdict(report, process.env.WESTMARCH_V2_VERIFIER_SIGNING_KEY)))
}
