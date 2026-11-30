from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """
    Configurações da aplicação, carregadas de variáveis de ambiente (.env).
    Manter a URL do banco aqui — e não hardcoded nos models — é o que
    permite trocar SQLite por Postgres/MySQL sem tocar em código de negócio.
    """
    database_url: str = "sqlite:///./app.db"
    app_name: str = "Sistema IoT Meteorológica"

    # Limiar de temperatura (°C) acima do qual uma leitura gera alerta automático.
    limiar_temperatura_max: float = 35.0
    # Limiar de umidade (%) abaixo do qual uma leitura gera alerta automático.
    limiar_umidade_min: float = 20.0
    # Minutos sem leitura para considerar um sensor "offline".
    minutos_sensor_offline: int = 30

    model_config = SettingsConfigDict(env_file=".env")


settings = Settings()
