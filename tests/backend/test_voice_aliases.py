import pytest

from schemas import Problem, Proposal, recognize, verify_proposal


@pytest.mark.parametrize(("phrase", "command"), [
    ("Échate para atrás.", "RETROCEDER"),
    ("Muévete hacia adelante", "AVANZAR"),
    ("Gira un poquito a la izquierda", "GIRAR_IZQUIERDA"),
    ("Levanta un poco el brazo", "SUBIR_BRAZO"),
    ("Enciende las luces", "LUZ"),
    ("Quédate quieta", "DETENER"),
])
def test_voice_aliases_keep_verified_numeric_command_contract(phrase, command):
    assert recognize(phrase) == (command, None)
    result = Proposal(valido=True, transcripcion=phrase, codigo=command, duracion_ms=500)
    assert verify_proposal(result, {command}, phrase).codigo == command


@pytest.mark.parametrize("phrase", [
    "No te eches para atrás", "Abre la pala o cierra la pala",
    "Avanza un poco y enciende las luces", "¿Qué puedes hacer?",
])
def test_voice_aliases_never_weaken_negation_or_single_command_validation(phrase):
    with pytest.raises(Problem) as failure:
        recognize(phrase)
    assert failure.value.status == 422
