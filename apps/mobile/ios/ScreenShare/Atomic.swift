// Based on the Jitsi Meet SDK screen-sharing sample (Apache License 2.0), as recommended by LiveKit's React Native SDK.
import Foundation

/// A value read and written from several threads (the ReplayKit callback and the socket's queue).
@propertyWrapper
struct Atomic<Value> {
  private var value: Value
  private let lock = NSLock()

  init(wrappedValue value: Value) { self.value = value }

  var wrappedValue: Value {
    get { load() }
    set { store(newValue) }
  }

  func load() -> Value {
    lock.lock(); defer { lock.unlock() }
    return value
  }

  mutating func store(_ newValue: Value) {
    lock.lock(); defer { lock.unlock() }
    value = newValue
  }
}
