export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

/** Validate input with a Zod schema, or stop the request with a 400. */
export function validate(schema, input) {
  const result = schema.safeParse(input ?? {});
  if (result.success) return result.data;
  const details = {};
  for (const issue of result.error.issues) details[issue.path.join('.') || 'form'] ??= issue.message;
  throw new HttpError(400, Object.values(details)[0], details);
}

export const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Run a paginated query and return the rows plus page information. */
export async function paginate(Model, filter, { page, limit, sort, populate = [], select }) {
  const query = Model.find(filter).sort(sort).skip((page - 1) * limit).limit(limit);
  if (select) query.select(select);
  for (const p of populate) query.populate(p);
  const [items, total] = await Promise.all([query.lean(), Model.countDocuments(filter)]);
  return { items, total, page, pages: Math.max(1, Math.ceil(total / limit)) };
}
