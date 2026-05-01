import os
import re

def check_env_files():
    results = []
    
    # Check Backend .env
    backend_env = "backend/.env"
    if os.path.exists(backend_env):
        results.append(f"--- Backend {backend_env} ---")
        with open(backend_env, "r") as f:
            content = f.read()
            # Keys to check
            keys = [
                "OPENWEATHER_API_KEY",
                "INDIA_GRID_API_KEY",
                "GROQ_API_KEY",
                "SUPABASE_URL",
                "SUPABASE_ANON_KEY"
            ]
            for key in keys:
                match = re.search(f"^{key}=(.*)", content, re.MULTILINE)
                if match:
                    val = match.group(1).strip()
                    if val and not val.startswith("#"):
                        results.append(f"  {key}: SET (starts with {val[:4]}...)")
                    else:
                        results.append(f"  {key}: EMPTY or COMMENTED")
                else:
                    results.append(f"  {key}: NOT FOUND")
    else:
        results.append(f"Backend .env NOT FOUND at {backend_env}")

    # Check Frontend .env.local
    frontend_env = ".env.local"
    if os.path.exists(frontend_env):
        results.append(f"\n--- Frontend {frontend_env} ---")
        with open(frontend_env, "r") as f:
            content = f.read()
            keys = [
                "NEXT_PUBLIC_API_URL",
                "NEXT_PUBLIC_SUPABASE_URL",
                "NEXT_PUBLIC_SUPABASE_ANON_KEY",
                "GROQ_API_KEY"
            ]
            for key in keys:
                match = re.search(f"^{key}=(.*)", content, re.MULTILINE)
                if match:
                    val = match.group(1).strip()
                    if val and not val.startswith("#"):
                        results.append(f"  {key}: SET (starts with {val[:4]}...)")
                    else:
                        results.append(f"  {key}: EMPTY or COMMENTED")
                else:
                    results.append(f"  {key}: NOT FOUND")
    else:
        results.append(f"Frontend .env.local NOT FOUND at {frontend_env}")

    return "\n".join(results)

if __name__ == "__main__":
    print(check_env_files())
