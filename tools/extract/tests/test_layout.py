from calcrim_extract.layout import _is_white, _visible


def test_white_fill_detection():
    assert _is_white((0.0, 0.0, 0.0, 0.0))  # CMYK white
    assert _is_white((1, 1, 1))
    assert _is_white(1.0)
    assert _is_white((1.0,))
    assert not _is_white((0.0, 0.0, 0.0, 1.0))  # CMYK black
    assert not _is_white((0, 0, 0))
    assert not _is_white(None)


def test_white_text_is_not_visible():
    base = {"size": 12.0, "fontname": "Times-Bold"}
    assert _visible({**base, "non_stroking_color": (0.0, 0.0, 0.0, 1.0)})
    assert not _visible({**base, "non_stroking_color": (0.0, 0.0, 0.0, 0.0)})


def test_underline_is_not_a_blank():
    from calcrim_extract.layout import _is_underline

    row = [{"text": "t", "x0": 10.0, "x1": 14.0}, {"text": "h", "x0": 14.0, "x1": 20.0}]
    assert _is_underline((9.0, 30.0, 100.0), row)  # letters over the rule
    assert not _is_underline((40.0, 90.0, 100.0), row)  # a blank after the text
