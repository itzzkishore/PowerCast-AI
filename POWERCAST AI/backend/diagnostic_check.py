import sys
import os
from pathlib import Path

# Add the current directory to sys.path to import the app
sys.path.append(os.getcwd())

def diagnostic():
    try:
        from app.core.config import settings
        print(f"API Title: {settings.api_title}")
        print(f"Environment: {settings.environment}")
        print(f"Supabase Configured: {settings.use_supabase}")
        
        if settings.supabase_url:
            print(f"Supabase URL: {settings.supabase_url[:15]}...")
        else:
            print("Supabase URL: MISSING")
            
        print(f"Weather API Key: {'SET' if settings.openweather_api_key else 'MISSING'}")
        print(f"India Grid API Key: {'SET' if settings.india_grid_api_key else 'MISSING'}")
        print(f"Groq API Key: {'SET' if settings.groq_api_key else 'MISSING'}")
        
        print("\nModel Files Status:")
        model_paths = {
            "Load Model": settings.model_path,
            "Training Config": settings.training_config_path,
            "Conformal Predictor": settings.conformal_path
        }
        
        for name, path in model_paths.items():
            exists = Path(path).exists()
            print(f"  {name}: {'EXISTS' if exists else 'MISSING'} ({path})")
            
    except Exception as e:
        print(f"Error during diagnostic: {e}")
        import traceback
        traceback.print_exc()

if __name__ == "__main__":
    diagnostic()
