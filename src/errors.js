export class AppError extends Error {
  constructor(message, { status = 500, code = 'INTERNAL_ERROR', details = null } = {}) {
    super(message);
    this.name = new.target.name;
    this.status = status;
    this.code = code;
    this.details = details;
  }
  toJSON() {
    return { error: { code: this.code, message: this.message, details: this.details } };
  }
}

export class ValidationError extends AppError {
  /** @param {Record<string,string>} fields field -> human readable problem */
  constructor(fields, message = 'Validation failed.') {
    super(message, { status: 400, code: 'VALIDATION_ERROR', details: fields });
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found.') {
    super(message, { status: 404, code: 'NOT_FOUND' });
  }
}

export class TransitionError extends AppError {
  constructor(message, { from, to }) {
    super(message, { status: 409, code: 'INVALID_TRANSITION', details: { from, to } });
  }
}
