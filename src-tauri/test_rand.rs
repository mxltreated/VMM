use rand::RngCore; use rand::thread_rng; fn main() { let mut x = [0u8; 4]; thread_rng().fill_bytes(&mut x); println!("{:?}", x); }
