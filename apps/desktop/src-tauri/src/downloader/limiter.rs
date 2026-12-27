use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Instant;
use tokio::sync::Mutex;
use tokio::time::sleep;

#[derive(Clone)]
pub struct RateLimiter {
    bytes_per_second: Arc<AtomicU64>,
    state: Arc<Mutex<LimiterState>>,
}

struct LimiterState {
    tokens: f64,
    last_refill: Instant,
}

impl RateLimiter {
    pub fn new(bytes_per_second: u64) -> Self {
        Self {
            bytes_per_second: Arc::new(AtomicU64::new(bytes_per_second)),
            state: Arc::new(Mutex::new(LimiterState {
                tokens: bytes_per_second as f64,
                last_refill: Instant::now(),
            })),
        }
    }

    pub fn set_limit(&self, bytes_per_second: u64) {
        self.bytes_per_second.store(bytes_per_second, Ordering::Relaxed);
    }

    pub fn get_limit(&self) -> u64 {
        self.bytes_per_second.load(Ordering::Relaxed)
    }

    pub async fn acquire(&self, count: usize) {
        let limit = self.bytes_per_second.load(Ordering::Relaxed);
        if limit == 0 {
            return; // Unlimited
        }

        let max_tokens = limit as f64;
        let requested = count as f64;

        loop {
            let mut state = self.state.lock().await;
            let now = Instant::now();
            let elapsed = now.duration_since(state.last_refill).as_secs_f64();
            state.last_refill = now;

            // Refill tokens. The cap must be at least the requested amount:
            // with a small limit (e.g. 10 KB/s) a single 64 KB read can never
            // be satisfied if tokens cap at the limit, and acquire() would
            // wait forever (deadlock found in QA review).
            let cap = max_tokens.max(requested);
            state.tokens = (state.tokens + elapsed * max_tokens).min(cap);

            if state.tokens >= requested {
                state.tokens -= requested;
                return;
            }

            // Need to wait for tokens
            let missing = requested - state.tokens;
            let wait_secs = (missing / max_tokens).max(0.01).min(1.0);
            drop(state);

            sleep(std::time::Duration::from_secs_f64(wait_secs)).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn acquire_larger_than_limit_does_not_deadlock() {
        // 2 KB/s limit, single 8 KB request: previously tokens capped at
        // 2048 so this waited forever. It must now complete (in ~3-4s).
        let limiter = RateLimiter::new(2048);
        tokio::time::timeout(std::time::Duration::from_secs(15), limiter.acquire(8192))
            .await
            .expect("acquire larger than the per-second limit deadlocked");
    }

    #[tokio::test]
    async fn acquire_within_limit_is_immediate() {
        let limiter = RateLimiter::new(1_000_000);
        tokio::time::timeout(std::time::Duration::from_secs(5), limiter.acquire(1024))
            .await
            .expect("small acquire under a large limit should be immediate");
    }
}
