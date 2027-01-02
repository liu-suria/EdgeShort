// Repeated hits on the newest entry need no delete/insert or TTL refresh.
// Keys are strings and stored values are never undefined.
export class LruMap extends Map {
  constructor(limit) {
    super();
    this.limit = limit;
  }

  get(key) {
    const value = super.get(key);
    if (value !== undefined && key !== this.newest) this.set(key, value);
    return value;
  }

  set(key, value) {
    super.delete(key);
    if (this.size >= this.limit) this.delete(this.keys().next().value);
    this.newest = key;
    return super.set(key, value);
  }
}
