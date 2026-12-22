import type { UsernameRejection } from "@telcoinpoker/shared";

export class UsernameTakenError extends Error {
  constructor() {
    super("That username is already taken.");
    this.name = "UsernameTakenError";
  }
}

export class ProfileExistsError extends Error {
  constructor() {
    super("This address already has a profile.");
    this.name = "ProfileExistsError";
  }
}

export class UsernameInvalidError extends Error {
  constructor(readonly reason: UsernameRejection) {
    super(`Username rejected: ${reason}`);
    this.name = "UsernameInvalidError";
  }
}

export class CountryInvalidError extends Error {
  constructor() {
    super("Unknown country code.");
    this.name = "CountryInvalidError";
  }
}
